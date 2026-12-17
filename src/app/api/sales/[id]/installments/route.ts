import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus } from "@/lib/payment-status";

/**
 * POST /api/sales/[id]/installments
 * Record payment for one or more installments.
 * Body: { installmentIds: string[], paidDate?: string }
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
    const { installmentIds: rawInstallmentIds, paidDate } = body;
    const installmentIds = Array.isArray(rawInstallmentIds)
      ? [...new Set(rawInstallmentIds.map((value: unknown) => String(value)))]
      : [];

    if (installmentIds.length === 0) {
      return NextResponse.json(
        { error: "اختر أقساطًا للدفع", code: "INSTALLMENT_IDS_REQUIRED" },
        { status: 400 }
      );
    }

    // Verify the order exists
    const order = await prisma.salesOrder.findUnique({
      where: { id: orderId },
      select: { id: true, paymentMethod: true },
    });

    if (!order) {
      return NextResponse.json(
        { error: "فاتورة البيع غير موجودة", code: "ORDER_NOT_FOUND" },
        { status: 404 }
      );
    }

    const paymentDateTime = paidDate ? new Date(paidDate) : new Date();
    if (!Number.isFinite(paymentDateTime.getTime())) {
      return NextResponse.json(
        { error: "تاريخ الدفع غير صالح", code: "INVALID_PAYMENT_DATE" },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const payableInstallments = await tx.installment.findMany({
        where: {
          id: { in: installmentIds },
          salesOrderId: orderId,
          status: { not: "PAID" },
        },
        select: { id: true, amount: true },
      });

      if (payableInstallments.length === 0) {
        throw new Error("NO_PENDING_INSTALLMENTS");
      }

      await tx.installment.updateMany({
        where: {
          id: { in: payableInstallments.map((inst) => inst.id) },
          salesOrderId: orderId,
        },
        data: {
          status: "PAID",
          paidDate: paymentDateTime,
        },
      });

      const paidAmount = payableInstallments.reduce((sum, inst) => sum + Number(inst.amount), 0);

      // Fetch order for customer/company info
      const orderInfo = await tx.salesOrder.findUnique({
        where: { id: orderId },
        select: { customerId: true, companyId: true },
      });

      if (orderInfo) {
        // Decrement customer remaining debt
        const debtBefore = await tx.customer.findUnique({
          where: { id: orderInfo.customerId },
          select: { remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: orderInfo.customerId },
          // No floor clamp: excess installment payment becomes credit under the
          // customer's account (رصيد تحت الحساب).
          data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) - paidAmount },
        });

        // Update customer ledger
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: orderInfo.customerId, companyId: orderInfo.companyId } },
          update: { balance: { decrement: paidAmount } },
          create: { customerId: orderInfo.customerId, companyId: orderInfo.companyId, balance: -paidAmount },
        });
      }

      // Increment paidAmount on the order
      await tx.salesOrder.update({
        where: { id: orderId },
        data: {
          paidAmount: { increment: paidAmount },
        },
      });

      // Recalculate payment status
      const newStatus = await recalculatePaymentStatus(tx, orderId);

      return { paidAmount, newStatus };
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
      paidAmount: result.paidAmount,
      paymentStatus: result.newStatus,
      order: updatedOrder,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "NO_PENDING_INSTALLMENTS") {
      return NextResponse.json(
        { error: "هذه الأقساط مسددة بالفعل", code: "NO_PENDING_INSTALLMENTS" },
        { status: 400 }
      );
    }
    console.error("Installment payment error:", error);
    return NextResponse.json(
      { error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" },
      { status: 500 }
    );
  }
}

export const POST = withApiErrors(POST__raw);
