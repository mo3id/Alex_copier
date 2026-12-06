import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction, requirePageAccess } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("suppliers");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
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
      return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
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
    return NextResponse.json({ error: "Failed to fetch supplier" }, { status: 500 });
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
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const { id } = await params;
    const body = await request.json();

    const supplier = await prisma.supplier.update({
      where: { id },
      data: body,
      include: { company: true },
    });

    return NextResponse.json(supplier);
  } catch (error) {
    return NextResponse.json({ error: "Failed to update supplier" }, { status: traceError("[suppliers:PUT] update failed", error) });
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
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const { id } = await params;

    const existing = await prisma.supplier.findUnique({
      where: { id },
      select: { id: true, name: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
    }

    // Check for purchase orders or financial vouchers/payments
    const linkedOrders = await prisma.purchaseOrder.findMany({
      where: { supplierId: id },
      select: { id: true, orderNumber: true, invoiceNumber: true },
      take: 3,
      orderBy: { createdAt: "desc" },
    });
    const poCount = await prisma.purchaseOrder.count({ where: { supplierId: id } });
    if (poCount > 0) {
      const refs = linkedOrders
        .map((o) => o.orderNumber || o.invoiceNumber || `PO-${o.id.slice(-8).toUpperCase()}`)
        .join("، ");
      return NextResponse.json(
        { error: `لا يمكن حذف المورد لأنه مرتبط بـ ${poCount} أمر شراء (${refs})`, code: "HAS_PURCHASE_ORDERS" },
        { status: 400 }
      );
    }
    const [txCount, payCount] = await Promise.all([
      typeof prisma.treasuryTransaction?.count === "function"
        ? prisma.treasuryTransaction.count({ where: { supplierId: id, isDeleted: false } })
        : Promise.resolve(0),
      typeof prisma.supplierPayment?.count === "function"
        ? prisma.supplierPayment.count({ where: { supplierId: id } })
        : Promise.resolve(0),
    ]);
    if (txCount > 0 || payCount > 0) {
      return NextResponse.json(
        {
          error: "لا يمكن حذف المورد لأنه مرتبط بسندات خزينة أو دفعات مالية. احذف أو اعكس السندات أولاً.",
          code: "HAS_SUPPLIER_TRANSACTIONS",
        },
        { status: 409 },
      );
    }

    await prisma.supplier.delete({ where: { id } });
    return NextResponse.json({ message: "Supplier deleted" });
  } catch (error) {
    console.error("Failed to delete supplier:", error);
    return NextResponse.json({ error: "Failed to delete supplier" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
