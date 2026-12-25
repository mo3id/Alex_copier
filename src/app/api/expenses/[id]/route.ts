import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit } from "@/lib/audit";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { TreasuryError, postTreasuryTransaction, reverseTreasuryTransaction } from "@/lib/treasury";
import { parseEgyptDateTimeLocal } from "@/lib/datetime";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

export const dynamic = "force-dynamic";

const expenseInclude = {
  company: true,
  payer: { select: { id: true, name: true } },
  expenseCategory: { select: { id: true, name: true } },
  treasury: { select: { id: true, name: true, code: true } },
  treasuryTransaction: {
    select: {
      id: true,
      partyType: true,
      investorId: true,
      isDeleted: true,
      status: true,
      reversedTransactionId: true,
      treasury: { select: { id: true, name: true, code: true } },
    },
  },
} as const;

function expenseDescription(category: string, description: string) {
  return `مصروف (${category}): ${description}`;
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("finance", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.expense.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        amount: true,
        date: true,
        treasuryTransaction: {
          select: {
            id: true,
            partyType: true,
            investorId: true,
            voucherType: true,
            direction: true,
            status: true,
            isDeleted: true,
            reversedTransactionId: true,
            treasuryId: true,
          },
        },
      },
    });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    if (!canActOnCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const body = await request.json();
    const categoryId = typeof body.categoryId === "string" && body.categoryId ? body.categoryId : null;
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const amount = Number(body.amount);

    if (typeof body.companyId === "string" && body.companyId && body.companyId !== existing.companyId) {
      return NextResponse.json(
        { error: "لا يمكن نقل المصروف إلى شركة أخرى", code: "EXPENSE_COMPANY_CHANGE_NOT_ALLOWED" },
        { status: 400 },
      );
    }
    if (!category) {
      return NextResponse.json({ error: "فئة المصروف مطلوبة", code: "CATEGORY_REQUIRED" }, { status: 400 });
    }
    if (!description) {
      return NextResponse.json({ error: "وصف المصروف مطلوب", code: "DESCRIPTION_REQUIRED" }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "مبلغ المصروف يجب أن يكون رقماً أكبر من صفر", code: "INVALID_AMOUNT" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: existing.companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    if (categoryId) {
      const cat = await prisma.expenseCategory.findUnique({ where: { id: categoryId }, select: { id: true, companyId: true } });
      if (!cat) {
        return NextResponse.json({ error: "الفئة غير موجودة", code: "CATEGORY_NOT_FOUND" }, { status: 400 });
      }
      if (cat.companyId !== existing.companyId) {
        return NextResponse.json({ error: "الفئة لا تخص الشركة المختارة", code: "CATEGORY_COMPANY_MISMATCH" }, { status: 400 });
      }
    }

    let expenseDate = existing.date;
    if (typeof body.date === "string" && body.date.trim()) {
      expenseDate = parseEgyptDateTimeLocal(body.date);
      if (Number.isNaN(expenseDate.getTime())) {
        return NextResponse.json({ error: "تاريخ المصروف غير صالح", code: "INVALID_EXPENSE_DATE" }, { status: 400 });
      }
    }

    const voucher = existing.treasuryTransaction;
    const requestedTreasuryId =
      typeof body.treasuryId === "string" && body.treasuryId.trim() ? body.treasuryId.trim() : null;
    const hasInvestorField = body.investorId !== undefined;
    const requestedInvestorId =
      typeof body.investorId === "string" && body.investorId.trim() ? body.investorId.trim() : null;
    const confirmCreateVoucher = body.confirmCreateVoucher === true;

    if (requestedInvestorId) {
      const investor = await prisma.investor.findUnique({
        where: { id: requestedInvestorId },
        select: { id: true, companyId: true, isActive: true },
      });
      if (!investor || investor.companyId !== existing.companyId) {
        return NextResponse.json(
          { error: "المستثمر غير موجود أو لا يتبع نفس شركة المصروف", code: "INVESTOR_INVALID" },
          { status: 400 },
        );
      }
      if (!investor.isActive) {
        return NextResponse.json({ error: "المستثمر غير نشط", code: "INVESTOR_INACTIVE" }, { status: 400 });
      }
    }

    const amountChanged = Math.round(Number(existing.amount) * 100) !== Math.round(amount * 100);
    const hasLiveVoucher = Boolean(
      voucher && !voucher.isDeleted && !voucher.reversedTransactionId && voucher.status === "POSTED",
    );
    const treasuryChanged =
      hasLiveVoucher && requestedTreasuryId !== null && requestedTreasuryId !== voucher?.treasuryId;
    const investorChanged =
      hasInvestorField &&
      (requestedInvestorId ?? null) !==
        (voucher?.partyType === "INVESTOR" ? voucher?.investorId ?? null : null);

    const updateData = {
      categoryId: categoryId || null,
      category,
      description,
      amount,
      date: expenseDate,
    };

    if (!hasLiveVoucher) {
      if (requestedInvestorId && !confirmCreateVoucher) {
        return NextResponse.json(
          {
            error: "هذا المصروف بدون سند خزينة. يرجى تأكيد إنشاء سند صرف من الخزينة لربطه بالمستثمر.",
            code: "EXPENSE_NO_TREASURY_VOUCHER",
          },
          { status: 409 },
        );
      }

      // A deleted/reversed voucher no longer moves cash, so the expense can be
      // edited directly. Detach it first so a replacement voucher can reuse
      // the unique expenseId.
      const expense = await auditTransaction(async (tx) => {
        if (voucher) {
          await tx.treasuryTransaction.update({ where: { id: voucher.id }, data: { expenseId: null } });
        }
        const updated = await tx.expense.update({
          where: { id },
          data: requestedInvestorId
            ? { ...updateData, treasuryId: requestedTreasuryId || undefined }
            : updateData,
          include: expenseInclude,
        });
        if (requestedInvestorId && confirmCreateVoucher) {
          await postTreasuryTransaction(tx, {
            companyId: existing.companyId,
            treasuryId: requestedTreasuryId || updated.treasuryId || undefined,
            direction: "OUT",
            voucherType: "PAYMENT",
            amount,
            transactionDate: expenseDate,
            description: expenseDescription(category, description),
            partyType: "INVESTOR",
            investorId: requestedInvestorId,
            expenseCategoryId: categoryId || null,
            expenseId: id,
            createdBy: actor.id,
            skipSideEffects: true,
          });
          return tx.expense.findUniqueOrThrow({ where: { id }, include: expenseInclude });
        }
        return updated;
      });
      return NextResponse.json(expense);
    }

    const nextInvestorId = hasInvestorField ? requestedInvestorId : voucher!.investorId;
    const nextPartyType = hasInvestorField
      ? requestedInvestorId
        ? "INVESTOR"
        : voucher!.partyType === "INVESTOR"
          ? "OTHER"
          : voucher!.partyType
      : voucher!.partyType;

    if (amountChanged || treasuryChanged || investorChanged) {
      // The voucher is live: reverse it, then post a fresh one for the edited
      // amounts. Detaching expenseId before the reversal keeps the expense row
      // (and its history) instead of letting the reversal delete it.
      const expense = await auditTransaction(async (tx) => {
        const original = await tx.treasuryTransaction.findUnique({ where: { id: voucher!.id } });
        if (!original) {
          throw new TreasuryError("سند الخزينة المرتبط غير موجود", "TREASURY_TX_NOT_FOUND", 404);
        }
        if (original.status !== "POSTED") {
          throw new TreasuryError("لا يمكن تعديل مصروف مرتبط بسند غير مرحّل", "TX_NOT_POSTED", 409);
        }
        if (original.expenseId) {
          await tx.treasuryTransaction.update({ where: { id: original.id }, data: { expenseId: null } });
        }
        await reverseTreasuryTransaction(tx, original.id, actor.id, "تعديل المصروف");

        await postTreasuryTransaction(tx, {
          companyId: existing.companyId,
          treasuryId: requestedTreasuryId || original.treasuryId || undefined,
          direction: original.direction,
          voucherType: original.voucherType,
          amount,
          transactionDate: expenseDate,
          description: expenseDescription(category, description),
          partyType: nextPartyType,
          investorId: nextInvestorId,
          expenseCategoryId: categoryId || null,
          expenseId: id,
          createdBy: actor.id,
          skipSideEffects: true,
        });
        return tx.expense.update({ where: { id }, data: updateData, include: expenseInclude });
      }, { timeout: 30000 });
      return NextResponse.json(expense);
    }

    // Non-financial edit on a live voucher: keep the same treasury movement.
    const expense = await auditTransaction(async (tx) => {
      await tx.treasuryTransaction.update({
        where: { id: voucher!.id },
        data: {
          description: expenseDescription(category, description),
          expenseCategoryId: categoryId || null,
          transactionDate: expenseDate,
          ...(hasInvestorField ? { partyType: nextPartyType, investorId: nextInvestorId } : {}),
        },
      });
      return tx.expense.update({ where: { id }, data: updateData, include: expenseInclude });
    });
    return NextResponse.json(expense);
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[expenses:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("finance", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    // The dialog asks why; the reason is kept with the expense it removes.
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
    const deleteReason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const existing = await prisma.expense.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        description: true,
        category: true,
        amount: true,
        date: true,
        treasuryId: true,
        treasuryTransaction: {
          select: { id: true, status: true, isDeleted: true, reversedTransactionId: true },
        },
      },
    });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    if (!canActOnCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    claimAudit("Expense");
    await auditTransaction(async (tx) => {
      const voucher = existing.treasuryTransaction;
      // Logged first: the branches below return early, and a delete that leaves
      // no trace in the approvals log is a delete nobody can account for.
      await recordAudit(tx, {
        entity: "Expense",
        entityId: id,
        action: "DELETE",
        before: {
          description: existing.description,
          category: existing.category,
          amount: existing.amount,
          date: existing.date,
          treasuryId: existing.treasuryId,
          voucher: voucher
            ? { id: voucher.id, reversed: Boolean(voucher.reversedTransactionId), softDeleted: voucher.isDeleted }
            : null,
          deleteReason: deleteReason || null,
        },
      });
      if (voucher && !voucher.isDeleted && !voucher.reversedTransactionId) {
        if (voucher.status === "POSTED") {
          // Reversing the voucher also removes the expense it belonged to, so
          // the cash refund and the row deletion stay atomic.
          // The reversal entry carries the reason the person wrote, not a
          // generic one: the journal is where someone reads why the money moved.
          await reverseTreasuryTransaction(tx, voucher.id, actor.id, deleteReason || "حذف المصروف");
          return;
        }
        // A live voucher that never posted has not moved money yet. It used to
        // be left behind here, which is how the expense disappeared and the
        // voucher stayed on the treasury screen. Retire it with the expense.
        await tx.treasuryTransaction.update({
          where: { id: voucher.id },
          data: { isDeleted: true, expenseId: null },
        });
        await tx.expense.deleteMany({ where: { id } });
        return;
      }
      if (voucher) {
        // Already deleted, or already a reversal: the money is back already,
        // only the link is left to clear.
        await tx.treasuryTransaction.update({ where: { id: voucher.id }, data: { expenseId: null } });
      } else {
        // No voucher at all is legitimate (an expense recorded without cash),
        // but it has to be visible in the log so a missing voucher is never
        // mistaken for a reversed one.
        console.warn("[expenses:DELETE] deleting an expense with no linked treasury voucher", id);
      }
      await tx.expense.deleteMany({ where: { id } });
    });
    return NextResponse.json({ message: "تم الحذف" });
  } catch (error: unknown) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
