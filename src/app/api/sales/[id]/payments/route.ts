import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { getEffectiveTotal } from "@/lib/payment-status";
import { salesPaymentNote } from "@/lib/customer-credit";
import { traceError } from "@/lib/prisma-errors";
import { postTreasuryTransaction, TreasuryError, distributeCustomerPaymentToOrders } from "@/lib/treasury";
import { crossCompanyResponse } from "@/lib/company-guard";

/**
 * POST /api/sales/[id]/payments
 * Collect against one sales order.
 *
 * This is the same operation as the customer screen's payment, reached from a
 * different door, so it must leave the same trail: the payment record, the
 * customer's debt and ledger, the receipt voucher and the treasury movement,
 * all or nothing. A collection that only lowers the debt books no cash.
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id: orderId } = await params;
    const body = await request.json();
    const { amount, paymentDate, notes } = body;

    // The company a collection is banked into is named by the client; refuse a
    // company this user may not act on before the order is even read.
    const requestedCompanyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
    const denied = crossCompanyResponse(actor, requestedCompanyId);
    if (denied) return denied;

    const paymentAmount = Number(amount);
    if (!paymentAmount || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const order = await prisma.salesOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        customerId: true,
        companyId: true,
        total: true,
        paidAmount: true,
        tradeInTotal: true,
        customer: { select: { id: true, name: true, remainingDebt: true } },
      },
    });

    if (!order) {
      return NextResponse.json({ error: "فاتورة البيع غير موجودة", code: "ORDER_NOT_FOUND" }, { status: 404 });
    }

    const effectiveTotal = await getEffectiveTotal(prisma, orderId, order.total);
    const remainingBalance = effectiveTotal - order.paidAmount - (order.tradeInTotal || 0);
    if (paymentAmount > remainingBalance + 0.01) {
      return NextResponse.json(
        {
          error: `المبلغ المدفوع (${paymentAmount}) يتجاوز المتبقي (${Math.max(0, remainingBalance).toFixed(2)})`,
          code: "OVERPAYMENT",
        },
        { status: 400 },
      );
    }

    const paymentDateTime = paymentDate ? new Date(paymentDate) : new Date();
    if (!Number.isFinite(paymentDateTime.getTime())) {
      return NextResponse.json({ error: "تاريخ الدفع غير صالح", code: "INVALID_PAYMENT_DATE" }, { status: 400 });
    }

    const companyId = requestedCompanyId || order.companyId;
    if (!companyId) {
      return NextResponse.json(
        { error: "اختر الشركة قبل تسجيل الدفعة، عشان التحصيل يتسجل في خزينتها", code: "COMPANY_REQUIRED" },
        { status: 400 },
      );
    }

    // The debt and the treasury must move together, so the treasury and the way
    // the money came in are required rather than guessed.
    const requestedTreasuryId = typeof body.treasuryId === "string" ? body.treasuryId.trim() : "";
    const paymentMethod = typeof body.paymentMethod === "string" ? body.paymentMethod.trim() : "";
    if (!requestedTreasuryId) {
      return NextResponse.json(
        { error: "اختر الخزينة اللي هتستلم المبلغ، عشان التحصيل يتسجل فيها", code: "TREASURY_REQUIRED" },
        { status: 400 },
      );
    }
    if (!paymentMethod) {
      return NextResponse.json(
        { error: "اختر طريقة الدفع (كاش، تحويل بنكي، شيك) قبل تسجيل الدفعة", code: "PAYMENT_METHOD_REQUIRED" },
        { status: 400 },
      );
    }

    const payment = await auditTransaction(async (tx) => {
      // Apply to this customer's open orders FIFO so every order's paidAmount
      // and status stay true, whichever door the money came through.
      const { applied } = await distributeCustomerPaymentToOrders(
        tx,
        order.customerId,
        companyId,
        paymentAmount,
      );

      await tx.customer.update({
        where: { id: order.customerId },
        data: {
          remainingDebt: order.customer.remainingDebt - paymentAmount,
          lastPaymentDate: paymentDateTime,
        },
      });

      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: order.customerId, companyId } },
        update: { balance: { decrement: paymentAmount } },
        create: { customerId: order.customerId, companyId, balance: -paymentAmount },
      });

      const record = await tx.customerPayment.create({
        data: {
          customerId: order.customerId,
          companyId,
          treasuryId: requestedTreasuryId,
          amount: paymentAmount,
          paymentDate: paymentDateTime,
          notes: notes || salesPaymentNote(orderId, "دفع"),
        },
      });

      await postTreasuryTransaction(tx, {
        accounting: "skip",
        companyId,
        treasuryId: requestedTreasuryId,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: paymentAmount,
        transactionDate: paymentDateTime,
        description: `تحصيل من العميل ${order.customer.name} — ${paymentMethod}${notes ? `: ${notes}` : ""}`,
        partyType: "CUSTOMER",
        customerId: order.customerId,
        customerPaymentId: record.id,
        createdBy: actor.id,
        skipSideEffects: true,
      });

      await postJournalEntry(tx, {
        companyId,
        date: paymentDateTime,
        description: `تحصيل من العميل ${order.customer.name}`,
        referenceType: "CUSTOMER_PAYMENT",
        referenceId: record.id,
        lines: [
          { accountId: await resolveAccountId(tx, companyId, "CASH"), debit: paymentAmount },
          { accountId: await resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE"), credit: paymentAmount },
        ],
      });

      return { record, applied };
    });

    const updatedOrder = await prisma.salesOrder.findUnique({
      where: { id: orderId },
      include: { customer: true, company: true, items: { include: { product: true, tradeInProduct: true } }, installments: true },
    });

    return NextResponse.json(
      {
        message: "تم تسجيل الدفع بنجاح",
        paymentId: payment.record.id,
        paidAmount: paymentAmount,
        paymentStatus: updatedOrder?.paymentStatus,
        order: updatedOrder,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    traceError("POST /api/sales/[id]/payments", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
