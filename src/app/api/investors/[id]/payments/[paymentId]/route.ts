import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany } from "@/lib/company-scope";
import {
  assertTreasuryMovementPeriodOpen,
  postTreasuryTransaction,
  reverseTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
  voucherEffectCompanyId,
} from "@/lib/treasury";


async function loadInvestorPaymentTx(paymentId: string, investorId: string) {
  const txRow = await prisma.treasuryTransaction.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      companyId: true,
      treasuryId: true,
      partyType: true,
      investorId: true,
      direction: true,
      voucherType: true,
      status: true,
      amount: true,
      transactionDate: true,
      description: true,
      reversedTransactionId: true,
      investor: { select: { id: true, name: true } },
    },
  });
  if (
    !txRow ||
    txRow.partyType !== "INVESTOR" ||
    txRow.investorId !== investorId ||
    txRow.direction !== "OUT" ||
    txRow.voucherType !== "PAYMENT"
  ) {
    return null;
  }
  return txRow;
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("investors", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    const body = await request.json();
    const { amount, paymentDate, paymentMethod, docNumber, notes, description, treasuryId, allowNegativeOverride } = body;

    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const existing = await loadInvestorPaymentTx(paymentId, id);
    if (!existing) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (existing.status !== "POSTED" || existing.reversedTransactionId) {
      return NextResponse.json(
        { error: "لا يمكن تعديل حركة معكوسة أو غير مرحّلة", code: "TX_NOT_EDITABLE" },
        { status: 409 },
      );
    }
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }

    const alreadyReversed = await prisma.treasuryTransaction.findUnique({
      where: { reversedTransactionId: existing.id },
      select: { id: true },
    });
    if (alreadyReversed) {
      return NextResponse.json(
        { error: "هذه الدفعة تم عكسها مسبقاً", code: "ALREADY_REVERSED" },
        { status: 409 },
      );
    }

    const payDate = paymentDate ? new Date(paymentDate) : existing.transactionDate;
    if (Number.isNaN(payDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الدفعة غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }

    const investorName = existing.investor?.name || "المستثمر";
    const builtDesc = (() => {
      if (typeof description === "string" && description.trim()) return description.trim();
      if (notes !== undefined || paymentMethod !== undefined || docNumber !== undefined) {
        const parts: string[] = [`صرف دفعة أرباح للمستثمر ${investorName}`];
        const m = typeof paymentMethod === "string" ? paymentMethod.trim() : "";
        if (m && m !== "CASH") parts.push(`(${m})`);
        const d = typeof docNumber === "string" ? docNumber.trim() : "";
        if (d) parts.push(`مرجع: ${d}`);
        const n = typeof notes === "string" ? notes.trim() : "";
        if (n) parts.push(n);
        return parts.join(" — ");
      }
      return existing.description;
    })();

    const updated = await auditTransaction(
      async (tx) => {
        const nextTreasuryId =
          typeof treasuryId === "string" && treasuryId
            ? (await validateTreasuryForCompany(tx, treasuryId, existing.companyId)) ?? existing.treasuryId
            : existing.treasuryId;

        const financialChanged =
          Math.abs(existing.amount - paymentAmount) > 0.005 || nextTreasuryId !== existing.treasuryId;

        if (!financialChanged) {
          return tx.treasuryTransaction.update({
            where: { id: existing.id },
            data: {
              transactionDate: payDate,
              description: builtDesc,
            },
            include: {
              treasury: { select: { id: true, name: true, code: true, type: true } },
            },
          });
        }

        await assertTreasuryMovementPeriodOpen(tx, existing.id, "تعديل");
        await reverseTreasuryTransaction(tx, existing.id, actor.id, "تعديل دفعة مستثمر");
        return postTreasuryTransaction(tx, {
          companyId: voucherEffectCompanyId(existing),
          treasuryId: nextTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: paymentAmount,
          transactionDate: payDate,
          description: builtDesc,
          partyType: "INVESTOR",
          investorId: id,
          createdBy: actor.id,
          allowNegativeOverride: allowNegativeOverride === true,
        });
      },
      { timeout: 20000 },
    );

    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[investor-payments/[paymentId]] PUT failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("investors", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    const existing = await loadInvestorPaymentTx(paymentId, id);
    if (!existing) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }

    const reversal = await auditTransaction(
      (tx) => reverseTreasuryTransaction(tx, existing.id, actor.id, "حذف دفعة مستثمر"),
      { timeout: 20000 },
    );

    return NextResponse.json({ ok: true, id: existing.id, reversalId: reversal.id });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[investor-payments/[paymentId]] DELETE failed:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
