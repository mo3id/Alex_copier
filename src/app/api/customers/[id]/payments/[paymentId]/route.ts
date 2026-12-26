import { withApiErrors, authFailure } from "@/lib/api-errors";
import {
  recomputeTreasuryBalanceAfter,
  reverseTreasuryTransaction,
  softDeleteTreasuryTransaction,
  TreasuryError,
  writeTreasuryAudit,
  type PrismaTx,
  voucherEffectCompanyId,
} from "@/lib/treasury";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction, recordAudit } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import {
  applyCustomerPaymentDelta,
  isLockedCustomerPayment,
  linkedOrderIdFromNotes,
  PaymentSyncError,
} from "@/lib/customer-payment-sync";
import { traceError } from "@/lib/prisma-errors";
import { ownEngineerId } from "@/lib/engineer-scope";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function denyForeignCustomer(
  actor: { id?: string; role?: string; companyId?: string | null } | null | undefined,
  customerId: string,
) {
  const isEngineer = (actor as { role?: string })?.role === "ENGINEER";
  const mine = isEngineer ? await ownEngineerId((actor as { id?: string })?.id) : null;
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { engineerId: true, companyId: true },
  });
  if (isEngineer && (!mine || customer?.engineerId !== mine)) {
    return NextResponse.json(
      { error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" },
      { status: 403 },
    );
  }
  // The payment moves this customer's debt and its treasury receipt, so it
  // belongs to the customer's company — not to whoever happens to hold the id.
  return crossCompanyResponse(actor as CompanyScopedActor, customer?.companyId ?? null);
}


function syncFailure(error: unknown) {
  if (error instanceof TreasuryError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof PaymentSyncError) {
    return NextResponse.json(
      {
        error:
          error.code === "EXCEEDS_ORDER_LIMIT"
            ? "المبلغ أكبر من المتبقي على الفاتورة المرتبطة"
            : "تعذر تحديث الدفعة",
        code: error.code,
      },
      { status: 400 },
    );
  }
  return NextResponse.json(
    { error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" },
    { status: traceError("[customer-payments:PUT] failed", error) },
  );
}

async function loadPayment(paymentId: string, customerId: string) {
  const payment = await prisma.customerPayment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      customerId: true,
      companyId: true,
      amount: true,
      paymentDate: true,
      notes: true,
    },
  });
  return payment && payment.customerId === customerId ? payment : null;
}

/**
 * Keep the treasury receipt in step with the payment it posted.
 *
 * Editing a payment moved the customer's debt, the ledger and the statement
 * while the receipt stayed at its original amount, so the treasury and the
 * statement disagreed — and deleting the payment afterwards reversed the old
 * amount and left the customer with a residual balance. The receipt is adjusted
 * here, inside the same transaction as the payment, or the edit is refused.
 */
async function syncLinkedVoucher(
  tx: PrismaTx,
  input: {
    paymentId: string;
    newAmount: number;
    newDate: Date;
    newCompanyId: string | null;
    actorId: string;
  },
) {
  const voucher = await tx.treasuryTransaction.findFirst({
    where: {
      customerPaymentId: input.paymentId,
      status: "POSTED",
      reversedTransactionId: null,
      isDeleted: false,
    },
    select: {
      id: true,
      companyId: true,
      treasuryId: true,
      amount: true,
      direction: true,
      transactionDate: true,
    },
  });
  if (!voucher) return null;

  if (input.newCompanyId && input.newCompanyId !== voucher.companyId) {
    throw new TreasuryError(
      "الدفعة مرحّلة في خزينة شركة أخرى، فلا يمكن نقلها إلى هذه الشركة. اعكس السند ثم سجّل الدفعة في الشركة الأخرى.",
      "PAYMENT_COMPANY_LOCKED",
      409,
    );
  }

  const oldAmount = Number(voucher.amount);
  const amountChanged = Math.abs(input.newAmount - oldAmount) > 0.005;
  const dateChanged =
    input.newDate.toISOString().slice(0, 10) !==
    new Date(voucher.transactionDate).toISOString().slice(0, 10);
  if (!amountChanged && !dateChanged) return voucher;

  const treasury = await tx.treasury.findUnique({ where: { id: voucher.treasuryId } });
  if (!treasury) throw new TreasuryError("الخزينة غير موجودة", "TREASURY_NOT_FOUND", 404);

  const signedDelta = voucher.direction === "IN" ? input.newAmount - oldAmount : oldAmount - input.newAmount;
  const balanceAfter = Math.round((Number(treasury.currentBalance) + signedDelta) * 100) / 100;
  if (!treasury.allowNegative && balanceAfter < 0) {
    throw new TreasuryError("رصيد الخزينة لا يكفي لتعديل هذا السند", "INSUFFICIENT_BALANCE", 400);
  }
  await tx.treasury.update({ where: { id: treasury.id }, data: { currentBalance: balanceAfter } });

  await tx.treasuryTransaction.update({
    where: { id: voucher.id },
    data: {
      amount: input.newAmount,
      transactionDate: input.newDate,
      balanceAfter,
      editedAt: new Date(),
      editedBy: input.actorId,
    },
  });

  await writeTreasuryAudit(tx, {
    transactionId: voucher.id,
    companyId: voucherEffectCompanyId(voucher),
    action: "EDIT",
    actorId: input.actorId,
    reason: "تعديل دفعة العميل — عُدّل السند معها في نفس العملية",
    oldValues: { amount: oldAmount, transactionDate: voucher.transactionDate },
    newValues: { amount: input.newAmount, transactionDate: input.newDate, customerPaymentId: input.paymentId },
  });

  // The running-balance labels of the rows after this one follow the amount.
  await recomputeTreasuryBalanceAfter(tx, voucher.treasuryId);
  return voucher;
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("customers", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    const denied = await denyForeignCustomer(actor, id);
    if (denied) return denied;
    const body = await request.json();
    const { amount, paymentDate, notes, companyId } = body;

    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const payment = await loadPayment(paymentId, id);
    if (!payment) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (isLockedCustomerPayment(payment.notes)) {
      return NextResponse.json(
        {
          error: "دفعة ناتجة عن رصيد تحت الحساب — تُدار من الفاتورة ولا يمكن تعديلها",
          code: "PAYMENT_LOCKED",
        },
        { status: 409 },
      );
    }

    const customer = await prisma.customer.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!customer) {
      return NextResponse.json(
        { error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" },
        { status: 404 },
      );
    }

    const newCompanyId =
      companyId === undefined ? payment.companyId : companyId ? String(companyId) : null;
    if (newCompanyId && newCompanyId !== payment.companyId) {
      const company = await prisma.company.findUnique({
        where: { id: newCompanyId },
        select: { id: true },
      });
      if (!company) {
        return NextResponse.json(
          { error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" },
          { status: 404 },
        );
      }
    }

    const oldAmount = Number(payment.amount);
    const delta = paymentAmount - oldAmount;
    const newDate = paymentDate ? new Date(paymentDate) : payment.paymentDate;
    const newNotes =
      notes === undefined
        ? payment.notes
        : typeof notes === "string" && notes.trim()
          ? notes.trim()
          : null;
    const linkedOrderId = linkedOrderIdFromNotes(payment.notes);

    const updated = await auditTransaction(async (tx) => {
      const record = await tx.customerPayment.update({
        where: { id: paymentId },
        data: {
          amount: paymentAmount,
          paymentDate: newDate,
          notes: newNotes,
          companyId: newCompanyId,
        },
        include: { company: { select: { id: true, name: true } } },
      });

      if (Math.abs(delta) > 0.001) {
        await tx.customer.update({
          where: { id },
          data: { remainingDebt: { increment: -delta } },
        });

        if (payment.companyId && newCompanyId === payment.companyId) {
          await tx.customerLedger.upsert({
            where: {
              customerId_companyId: { customerId: id, companyId: payment.companyId },
            },
            update: { balance: { decrement: delta } },
            create: { customerId: id, companyId: payment.companyId, balance: -delta },
          });
        } else {
          if (payment.companyId) {
            await tx.customerLedger.upsert({
              where: {
                customerId_companyId: { customerId: id, companyId: payment.companyId },
              },
              update: { balance: { increment: oldAmount } },
              create: { customerId: id, companyId: payment.companyId, balance: oldAmount },
            });
          }
          if (newCompanyId) {
            await tx.customerLedger.upsert({
              where: { customerId_companyId: { customerId: id, companyId: newCompanyId } },
              update: { balance: { decrement: paymentAmount } },
              create: {
                customerId: id,
                companyId: newCompanyId,
                balance: -paymentAmount,
              },
            });
          }
        }

        await applyCustomerPaymentDelta(tx, id, delta, linkedOrderId);
      }

      // The receipt that posted for this payment has to move with it: the
      // statement, the balances screen and the treasury all read from it.
      await syncLinkedVoucher(tx, {
        paymentId,
        newAmount: paymentAmount,
        newDate,
        newCompanyId,
        actorId: actor.id,
      });

      const latest = await tx.customerPayment.findFirst({
        where: { customerId: id },
        orderBy: { paymentDate: "desc" },
        select: { paymentDate: true },
      });
      await tx.customer.update({
        where: { id },
        data: { lastPaymentDate: latest?.paymentDate ?? null },
      });

      return record;
    });

    return NextResponse.json(updated);
  } catch (error) {
    return syncFailure(error);
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("customers", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    // Deleting a payment moves money: it restores the customer's debt and
    // reverses the receipt voucher. Every other money-moving delete in the app
    // demands a written reason and records it, so this one does too.
    const body = await request.json().catch(() => ({}));
    const reason = typeof (body as { reason?: unknown })?.reason === "string"
      ? ((body as { reason: string }).reason).trim()
      : "";
    if (reason.length < 3) {
      return NextResponse.json(
        { error: "سبب الحذف مطلوب (٣ حروف على الأقل)", code: "DELETE_REASON_REQUIRED" },
        { status: 400 },
      );
    }
    const denied = await denyForeignCustomer(actor, id);
    if (denied) return denied;
    const payment = await loadPayment(paymentId, id);
    if (!payment) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (isLockedCustomerPayment(payment.notes)) {
      return NextResponse.json(
        {
          error: "دفعة ناتجة عن رصيد تحت الحساب — تُدار من الفاتورة ولا يمكن حذفها",
          code: "PAYMENT_LOCKED",
        },
        { status: 409 },
      );
    }

    const amount = Number(payment.amount);
    const linkedOrderId = linkedOrderIdFromNotes(payment.notes);

    // A payment is a receipt in a treasury as well as a debt reduction. If it
    // posted one, the voucher is reversed instead of the record being deleted
    // on its own, so the cash and the debt always come back together.
    const voucher = await prisma.treasuryTransaction.findFirst({
      where: { customerPaymentId: paymentId, isDeleted: false },
      select: { id: true, companyId: true },
    });
    if (voucher) {
      await auditTransaction(async (tx) => {
        // The receipt and its reversal leave the treasury with the payment
        // (Momen, 26/12). Reversing and keeping both left a deleted payment as a
        // pair of vouchers in the box that nobody could read as «gone»; deleting
        // the voucher restores the cash, closes its journal entry out, and
        // removes the payment row with its debt and ledger in the same step.
        await recordAudit(tx, {
          entity: "CustomerPayment",
          entityId: paymentId,
          action: "DELETE",
          companyId: payment.companyId ?? null,
          before: payment,
          after: { reason, deletedWithVoucher: voucher.id },
        });
        await softDeleteTreasuryTransaction(tx, voucher.id, actor.id, `حذف دفعة عميل — ${reason}`);
        await tx.approvalLog.create({
          data: {
            userId: actor.id,
            action: "DELETE",
            entityType: "CustomerPayment",
            entityId: paymentId,
            notes: `حذف دفعة عميل بمبلغ ${amount} — السبب: ${reason}`,
          },
        });
        // The stamp has to follow the payments that still exist, otherwise the
        // list shows «آخر دفعة» for a payment that was deleted.
        const latest = await tx.customerPayment.findFirst({
          where: { customerId: id },
          orderBy: { paymentDate: "desc" },
          select: { paymentDate: true },
        });
        await tx.customer.update({
          where: { id },
          data: { lastPaymentDate: latest?.paymentDate ?? null },
        });
      });
      return NextResponse.json({ message: "تم الحذف" });
    }

    await auditTransaction(async (tx) => {
      await recordAudit(tx, {
        entity: "CustomerPayment",
        entityId: paymentId,
        action: "DELETE",
        companyId: payment.companyId ?? null,
        before: payment,
        after: { reason, deletedWithVoucher: null },
      });
      await tx.customerPayment.delete({ where: { id: paymentId } });

      await tx.approvalLog.create({
        data: {
          userId: actor.id,
          action: "DELETE",
          entityType: "CustomerPayment",
          entityId: paymentId,
          notes: `حذف دفعة عميل بمبلغ ${amount} (بدون سند خزينة) — السبب: ${reason}`,
        },
      });

      await tx.customer.update({
        where: { id },
        data: { remainingDebt: { increment: amount } },
      });

      if (payment.companyId) {
        await tx.customerLedger.upsert({
          where: {
            customerId_companyId: { customerId: id, companyId: payment.companyId },
          },
          update: { balance: { increment: amount } },
          create: { customerId: id, companyId: payment.companyId, balance: amount },
        });
      }

      await applyCustomerPaymentDelta(tx, id, -amount, linkedOrderId);

      const latest = await tx.customerPayment.findFirst({
        where: { customerId: id },
        orderBy: { paymentDate: "desc" },
        select: { paymentDate: true },
      });
      await tx.customer.update({
        where: { id },
        data: { lastPaymentDate: latest?.paymentDate ?? null },
      });
    });

    return NextResponse.json({ message: "تم الحذف" });
  } catch (error) {
    if (error instanceof PaymentSyncError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" },
      { status: traceError("[customer-payments:DELETE] failed", error) },
    );
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
