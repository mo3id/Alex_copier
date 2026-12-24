import { withApiErrors, authFailure } from "@/lib/api-errors";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit } from "@/lib/audit";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifySettlementVerified } from "@/lib/notifications";
import { traceError } from "@/lib/prisma-errors";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  softDeleteTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("settlements");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const settlement = await prisma.settlement.findUnique({
      where: { id },
      include: {
        company: true,
        customer: true,
        engineer: true,
        collector: true,
        verifier: true,
      },
    });

    if (!settlement) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(user as CompanyScopedActor, settlement.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json(settlement);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Verification is a finance/management action on the settlements page.
    const actor = await requireAction("settlements", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();

    const existing = await prisma.settlement.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "التسوية غير موجودة", code: "SETTLEMENT_NOT_FOUND" }, { status: 404 });
    }

    // T36: a verified cash settlement with no treasury entry (older rows) can be
    // posted once, on request. It does not touch the customer balance again.
    if (body.postToTreasury === true && !body.status && existing.status === "VERIFIED") {
      if (!["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"].includes((actor as { role?: string }).role ?? "")) {
        return NextResponse.json({ error: "لا تملك صلاحية الترحيل للخزينة", code: "FORBIDDEN" }, { status: 403 });
      }
      const posted = await auditTransaction(async (tx) => {
        const already = await tx.treasuryTransaction.findUnique({ where: { settlementId: id }, select: { id: true } });
        if (already) return null;
        const targetTreasuryId =
          (await validateTreasuryForCompany(
            tx,
            typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : existing.treasuryId,
            existing.companyId,
          )) || (await ensureDefaultTreasury(tx, existing.companyId)).id;
        await tx.settlement.update({ where: { id }, data: { treasuryId: targetTreasuryId } });
        await postTreasuryTransaction(tx, {
          accounting: "skip",
          companyId: existing.companyId,
          treasuryId: targetTreasuryId,
          direction: existing.direction === "SUBTRACTION" ? "OUT" : "IN",
          voucherType: existing.direction === "SUBTRACTION" ? "PAYMENT" : "RECEIPT",
          amount: existing.amount,
          description: `تسوية معتمدة (${existing.settlementNumber}): ${existing.reason}`,
          partyType: "SETTLEMENT",
          customerId: existing.customerId,
          settlementId: id,
          ...readOverdraftConfirmation(body),
          createdBy: actor.id,
          skipSideEffects: true,

        });
        return true;
      });
      if (!posted) {
        return NextResponse.json({ error: "التسوية مرحّلة للخزينة بالفعل", code: "ALREADY_POSTED" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, posted: true });
    }

    // إلغاء التحقق: التسوية ترجع «غير متحقق منها» وأثرها يترجع بالكامل
    // (رصيد العميل + دفتر العميل + حركة الخزينة) في نفس المعاملة، بسبب مكتوب.
    if (body.unverify === true) {
      if (!["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"].includes((actor as { role?: string }).role ?? "")) {
        return NextResponse.json({ error: "لا تملك صلاحية إلغاء التحقق من التسويات", code: "FORBIDDEN" }, { status: 403 });
      }
      if (existing.status !== "VERIFIED") {
        return NextResponse.json({ error: "التسوية غير متحقق منها أصلاً", code: "SETTLEMENT_NOT_VERIFIED" }, { status: 409 });
      }
      const unverifyReason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (unverifyReason.length < 3) {
        return NextResponse.json({ error: "اكتب سبب إلغاء التحقق", code: "UNVERIFY_REASON_REQUIRED" }, { status: 400 });
      }
      const amount = Number(existing.amount);
      // Undoing a treasury voucher walks the whole treasury to renumber the
      // running balances, which takes longer than Prisma's five-second default
      // and used to surface as «حدث خطأ غير متوقع». The work is still one
      // transaction; it just gets the time it needs.
      const reverted = await auditTransaction(async (tx) => {
        if (existing.customerId && Number.isFinite(amount) && amount > 0) {
          const effect = existing.direction === "SUBTRACTION" ? amount : -amount;
          const reversal = -effect;
          await tx.customer.update({
            where: { id: existing.customerId },
            data: { remainingDebt: { increment: reversal } },
          });
          await tx.customerLedger.upsert({
            where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
            update: { balance: { increment: reversal } },
            create: { customerId: existing.customerId, companyId: existing.companyId, balance: reversal },
          });
        }
        const linked = await tx.treasuryTransaction.findUnique({ where: { settlementId: id } });
        if (linked && !linked.isDeleted) {
          await softDeleteTreasuryTransaction(
            tx,
            linked.id,
            actor.id,
            `إلغاء التحقق من التسوية ${existing.settlementNumber}: ${unverifyReason}`,
          );
          // The voucher stays in the ledger as a cancelled record, but it must
          // stop owning the settlement: settlementId is unique, so leaving it
          // set would block the next verification from posting its own entry.
          await tx.treasuryTransaction.update({
            where: { id: linked.id },
            data: { settlementId: null },
          });
        }
        return tx.settlement.update({
          where: { id },
          data: { status: "INITIAL", verifiedBy: null, treasuryId: null },
          include: { company: true, customer: true, engineer: true, collector: true, verifier: true },
        });
      }, { timeout: 30_000, maxWait: 15_000 });
      return NextResponse.json(reverted);
    }

    if (body.status === "VERIFIED") {
      if (!["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"].includes((actor as { role?: string }).role ?? "")) {
        return NextResponse.json({ error: "لا تملك صلاحية التحقق من التسويات", code: "FORBIDDEN" }, { status: 403 });
      }
      // Two-step rule: the collector cannot verify his own collection.
      if (existing.collectedBy === actor.id) {
        return NextResponse.json(
          { error: "لا يمكنك التحقق من تسوية قمت أنت بتحصيلها", code: "SELF_VERIFICATION_NOT_ALLOWED" },
          { status: 403 },
        );
      }
      if (existing.status === "VERIFIED") {
        return NextResponse.json({ error: "التسوية تم التحقق منها بالفعل", code: "ALREADY_VERIFIED" }, { status: 409 });
      }
    } else if (body.status && body.status !== "INITIAL") {
      return NextResponse.json({ error: "حالة غير صالحة", code: "INVALID_STATUS" }, { status: 400 });
    }

    const data: Record<string, unknown> = {};
    if ("status" in body) data.status = body.status;
    if ("reason" in body && !body.status) data.reason = body.reason;

    // An amount or a reason can be corrected while the settlement is still
    // «أولي», which is the state a mistake is made in. Once it is verified the
    // money has moved and the record is history: it is reversed, not rewritten.
    if (body.amount !== undefined) {
      if (existing.status !== "INITIAL") {
        return NextResponse.json(
          {
            error: "لا يمكن تعديل مبلغ تسوية بعد التحقق منها. البديل: سجّل تسوية جديدة بالفرق بدل تعديل السجل القديم.",
            code: "SETTLEMENT_LOCKED_AFTER_VERIFICATION",
          },
          { status: 409 },
        );
      }
      // Same rule as the create path: a settlement is a positive amount with its
      // direction saying which way the money went.
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: "المبلغ يجب أن يكون رقمًا أكبر من صفر", code: "AMOUNT_INVALID" }, { status: 400 });
      }
      data.amount = amount;
    }
    if (body.status === "VERIFIED") data.verifiedBy = actor.id;
    if ("direction" in body) {
      if (body.direction !== "ADDITION" && body.direction !== "SUBTRACTION") {
        return NextResponse.json({ error: "اتجاه غير صالح", code: "INVALID_DIRECTION" }, { status: 400 });
      }
      data.direction = body.direction;
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "لا توجد بيانات للتحديث", code: "NO_CHANGES" }, { status: 400 });
    }

    const verifyingNow = body.status === "VERIFIED" && existing.status !== "VERIFIED";

    const settlement = await auditTransaction(async (tx) => {
      const updated = await tx.settlement.update({
        where: { id },
        data,
        include: {
          company: true,
          customer: true,
          engineer: true,
          collector: true,
          verifier: true,
        },
      });

      // Post the settlement to the customer's balance the moment it is verified:
      // ADDITION = money collected (reduces their debt; any excess becomes money
      // under their account = رصيد تحت الحساب). SUBTRACTION = money given to the
      // customer (increases their debt).
      if (verifyingNow && updated.customerId) {
        const effect = updated.direction === "SUBTRACTION" ? updated.amount : -updated.amount;
        const debtBefore = await tx.customer.findUnique({
          where: { id: updated.customerId },
          select: { remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: updated.customerId },
          data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) + effect },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: updated.customerId, companyId: updated.companyId } },
          update: { balance: { increment: effect } },
          create: { customerId: updated.customerId, companyId: updated.companyId, balance: effect },
        });
      }

      if (verifyingNow && (body.postToTreasury === true || typeof body.treasuryId === "string")) {
        const targetTreasuryId =
          (await validateTreasuryForCompany(
            tx,
            typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null,
            updated.companyId,
          )) || (await ensureDefaultTreasury(tx, updated.companyId)).id;

        await tx.settlement.update({
          where: { id: updated.id },
          data: { treasuryId: targetTreasuryId },
        });

        await postTreasuryTransaction(tx, {
          accounting: "skip",
          companyId: updated.companyId,
          treasuryId: targetTreasuryId,
          direction: updated.direction === "SUBTRACTION" ? "OUT" : "IN",
          voucherType: updated.direction === "SUBTRACTION" ? "PAYMENT" : "RECEIPT",
          amount: updated.amount,
          description: `تسوية معتمدة (${updated.settlementNumber}): ${updated.reason}`,
          partyType: "SETTLEMENT",
          customerId: updated.customerId,
          settlementId: updated.id,
          ...readOverdraftConfirmation(body),
          createdBy: actor.id,
          skipSideEffects: true,

        });
      }

      return updated;
    });

    if (settlement.status === "VERIFIED" && existing.status !== "VERIFIED") {
      void notifySettlementVerified({
        settlementId: settlement.id,
        settlementNumber: settlement.settlementNumber,
        collectedByUserId: settlement.collectedBy,
        verifierId: actor.id,
      }).catch(() => undefined);
    }

    return NextResponse.json(settlement);
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[settlements:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("settlements", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    // The dialog asks why, and the reason is part of the record: an audit row
    // that says a settlement was deleted but not why is half a record.
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
    const deleteReason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const existing = await prisma.settlement.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    // One action, one confirmation: deleting a verified settlement undoes its
    // verification (returns the treasury movement and the customer effect) and
    // then deletes it, all in one transaction. The screen confirms what will
    // happen before calling this; nothing is destroyed silently.
    if (existing.status === "VERIFIED") {
      const amount = Number(existing.amount);
      await auditTransaction(async (tx) => {
        if (existing.customerId && Number.isFinite(amount) && amount > 0) {
          const effect = existing.direction === "SUBTRACTION" ? amount : -amount;
          const reversal = -effect;
          await tx.customer.update({
            where: { id: existing.customerId },
            data: { remainingDebt: { increment: reversal } },
          });
          await tx.customerLedger.upsert({
            where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
            update: { balance: { increment: reversal } },
            create: { customerId: existing.customerId, companyId: existing.companyId, balance: reversal },
          });
        }
        const linked = await tx.treasuryTransaction.findUnique({ where: { settlementId: id } });
        if (linked && !linked.isDeleted) {
          await softDeleteTreasuryTransaction(
            tx,
            linked.id,
            actor.id,
            `حذف التسوية ${existing.settlementNumber} — رجوع حركة الخزينة`,
          );
          await tx.treasuryTransaction.update({ where: { id: linked.id }, data: { settlementId: null } });
        }
        // The entry is not closed out here: softDeleteTreasuryTransaction above
        // already posts the reversal for the settlement's entry, and closing it
        // out twice cancelled the original twice — the ledger lost the receipt
        // by its own amount. One document, one reversal.
        await recordAudit(tx, {
          entity: "Settlement",
          entityId: id,
          action: "DELETE",
          before: {
            settlementNumber: existing.settlementNumber,
            amount: existing.amount,
            direction: existing.direction,
            status: existing.status,
            customerId: existing.customerId,
            treasuryVoucher: linked ? linked.id : null,
            note: "حذف تسوية تم التحقق منها — رجّعنا حركة الخزينة والرصيد",
            deleteReason: deleteReason || null,
          },
        });
        await tx.settlement.delete({ where: { id } });
      }, { timeout: 30_000, maxWait: 15_000 });
      return NextResponse.json({
        message: "تم حذف التسوية ورجّعنا حركة الخزينة زي ما كانت.",
      });
    }
    claimAudit("Settlement");
    await prisma.$transaction(async (tx) => {
      await recordAudit(tx, {
        entity: "Settlement",
        entityId: id,
        action: "DELETE",
        before: {
          settlementNumber: existing.settlementNumber,
          amount: existing.amount,
          direction: existing.direction,
          status: existing.status,
          customerId: existing.customerId,
          deleteReason: deleteReason || null,
        },
      });
      await tx.settlement.delete({ where: { id } });
    });
    return NextResponse.json({ message: "تم الحذف" });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
