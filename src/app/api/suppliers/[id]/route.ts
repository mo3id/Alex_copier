import { withApiErrors, authFailure, unknownFieldBody, unknownFieldName } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { archivedBecauseUsedMessage, supplierUsage } from "@/lib/record-usage";
import { requireAuth, requireAction, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { traceError } from "@/lib/prisma-errors";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("suppliers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        company: true,
        purchaseOrders: {
          orderBy: { orderDate: "desc" },
          include: {
            items: {
              include: { product: { select: { id: true, name: true, sku: true } } },
            },
          },
        },
        returns: {
          orderBy: { createdAt: "desc" },
          include: {
            product: { select: { id: true, name: true, sku: true } },
          },
        },
        payments: {
          orderBy: { paymentDate: "desc" },
          include: { company: { select: { id: true, name: true } } },
        },
        treasuryTransactions: {
          where: { partyType: "SUPPLIER", status: "POSTED" },
          select: {
            id: true,
            companyId: true,
            voucherType: true,
            voucherNumber: true,
            amount: true,
            transactionDate: true,
            description: true,
            reversedTransactionId: true,
            createdAt: true,
            company: { select: { id: true, name: true } },
          },
          orderBy: { transactionDate: "desc" },
        },
      },
    });

    if (!supplier) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // A supplier belongs to one company. The list was scoped but this detail was
    // not, so a company manager holding another company's supplier id could read
    // its purchases, payments and vouchers.
    if (!canViewCompanyReport(user, supplier.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const reversedIds = new Set(
      (supplier.treasuryTransactions ?? [])
        .map((t) => t.reversedTransactionId)
        .filter((tid): tid is string => Boolean(tid)),
    );
    const treasuryReceipts = (supplier.treasuryTransactions ?? [])
      .filter((t) => t.voucherType === "RECEIPT" && !t.reversedTransactionId && !reversedIds.has(t.id))
      .map((t) => ({
        id: `treasury-${t.id}`,
        supplierId: supplier.id,
        companyId: t.companyId,
        purchaseOrderId: null,
        amount: -t.amount,
        paymentDate: t.transactionDate,
        paymentMethod: "RECEIPT",
        docNumber: t.voucherNumber,
        notes: `استلام نقدية من المورد: ${t.description}`,
        createdAt: t.createdAt,
        company: t.company,
      }));
    const mergedPayments = [...supplier.payments, ...treasuryReceipts].sort(
      (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime(),
    );

    const totalPurchases = supplier.purchaseOrders
      .filter((o) => o.status !== "DRAFT" && o.status !== "CANCELLED")
      .reduce((sum, o) => sum + (o.total || 0), 0);
    const totalPayments = mergedPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const returnsTotal = supplier.returns
      .filter((r) => r.status === "APPROVED" || r.status === "COMPLETED")
      .reduce((sum, r) => sum + (r.total || 0), 0);
    const balance = totalPurchases - totalPayments;
    const lastPayment = mergedPayments.find((p) => p.amount > 0) || null;

    return NextResponse.json({
      ...supplier,
      payments: mergedPayments,
      totalPurchases,
      totalPayments,
      returnsTotal,
      balance,
      ordersCount: supplier.purchaseOrders.length,
      paymentsCount: mergedPayments.length,
      lastPaymentDate: lastPayment ? lastPayment.paymentDate : null,
      lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("suppliers", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const body = await request.json();

    const before = await prisma.supplier.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const supplier = await prisma.supplier.update({
      where: { id },
      data: body,
      include: { company: true },
    });

    return NextResponse.json(supplier);
  } catch (error) {
    // A field the table does not have is a client mistake with a name; say the
    // name instead of the generic "nothing was saved".
    const unknownField = unknownFieldName(error);
    if (unknownField) {
      return NextResponse.json(unknownFieldBody(unknownField), { status: 400 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[suppliers:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("suppliers", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;

    const existing = await prisma.supplier.findUnique({
      where: { id },
      select: { id: true, name: true, companyId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // Deleting crosses companies too: a company manager could delete another
    // company's supplier by id, along with its purchase history.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // Only references that still carry an effect block a hard delete. A fully
    // reversed voucher pair nets to zero, so it must not keep the supplier
    // alive: that used to make a supplier undeletable forever.
    const usage = await supplierUsage(id);
    if (usage.live > 0) {
      const archived = await prisma.supplier.update({
        where: { id },
        data: { isActive: false },
      });
      return NextResponse.json(
        {
          archived: true,
          supplier: archived,
          message: archivedBecauseUsedMessage("المورد", usage),
          code: "SUPPLIER_ARCHIVED",
          usage: usage.details,
        },
        { status: 200 },
      );
    }

    await prisma.supplier.delete({ where: { id } });
    return NextResponse.json({ message: "تم حذف المورد", archived: false });
  } catch (error) {
    console.error("Failed to delete supplier:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
