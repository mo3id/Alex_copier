import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus, getEffectiveTotal } from "@/lib/payment-status";
import { salesPaymentNote } from "@/lib/customer-credit";
import { traceError } from "@/lib/prisma-errors";

/**
 * POST /api/sales/[id]/payments
 * Record a payment against a specific sales order (for CREDIT/MIXED orders).
 * Body: { amount: number, paymentDate?: string, notes?: string, companyId?: string }
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const { id: orderId } = await params;
    const body = await request.json();
    const { amount, paymentDate, notes } = body;

    const paymentAmount = Number(amount);
    if (!paymentAmount || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 }
      );
    }

    // Fetch the order
    const order = await prisma.salesOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        customerId: true,
        companyId: true,
        total: true,
        paidAmount: true,
        tradeInTotal: true,
        paymentMethod: true,
      },
    });

    if (!order) {
      return NextResponse.json(
        { error: "فاتورة البيع غير موجودة", code: "ORDER_NOT_FOUND" },
        { status: 404 }
      );
    }

    const effectiveTotal = await getEffectiveTotal(prisma, orderId, order.total);
    const remainingBalance = effectiveTotal - order.paidAmount - (order.tradeInTotal || 0);
    if (paymentAmount > remainingBalance + 0.01) {
      return NextResponse.json(
        { error: `المبلغ المدفوع (${paymentAmount}) يتجاوز المتبقي (${Math.max(0, remainingBalance).toFixed(2)})`, code: "OVERPAYMENT" },
        { status: 400 }
      );
    }

    const paymentDateTime = paymentDate ? new Date(paymentDate) : new Date();
    if (!Number.isFinite(paymentDateTime.getTime())) {
      return NextResponse.json({ error: "تاريخ الدفع غير صالح", code: "INVALID_PAYMENT_DATE" }, { status: 400 });
    }
    const targetCompanyId = order.companyId;

    const result = await prisma.$transaction(async (tx) => {
      // Create customer payment record
      await tx.customerPayment.create({
        data: {
          customerId: order.customerId,
          companyId: targetCompanyId,
          amount: paymentAmount,
          paymentDate: paymentDateTime,
          notes: notes || salesPaymentNote(orderId, "دفع"),
        },
      });

      // Update customer remaining debt
      const debtBefore = await tx.customer.findUnique({
        where: { id: order.customerId },
        select: { remainingDebt: true },
      });
      // No floor clamp: any payment beyond the outstanding debt becomes money
      // under the customer's account (رصيد تحت الحساب) instead of being lost.
      await tx.customer.update({
        where: { id: order.customerId },
        data: {
          remainingDebt: (debtBefore?.remainingDebt ?? 0) - paymentAmount,
          lastPaymentDate: paymentDateTime,
        },
      });

      // Update customer ledger
      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: order.customerId, companyId: targetCompanyId } },
        update: { balance: { decrement: paymentAmount } },
        create: { customerId: order.customerId, companyId: targetCompanyId, balance: -paymentAmount },
      });

      // Increment paidAmount on the order
      await tx.salesOrder.update({
        where: { id: orderId },
        data: {
          paidAmount: { increment: paymentAmount },
        },
      });

      // Recalculate payment status
      const newStatus = await recalculatePaymentStatus(tx, orderId);

      return { paymentAmount, newStatus };
    });

    // Fetch updated order
    const updatedOrder = await prisma.salesOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        company: true,
        items: { include: { product: true, tradeInProduct: true } },
        installments: true,
      },
    });

    return NextResponse.json({
      message: "تم تسجيل الدفع بنجاح",
      paidAmount: result.paymentAmount,
      paymentStatus: result.newStatus,
      order: updatedOrder,
    });
  } catch (error) {
    return NextResponse.json(
      { error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" },
      { status: traceError("[sales/payments:POST] record failed", error) }
    );
  }
}

export const POST = withApiErrors(POST__raw);
