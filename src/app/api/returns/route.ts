import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { nextDocumentNumber } from "@/lib/document-number";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { returnValueForLine } from "@/lib/sales-return-value";
import { createSimpleReturns } from "@/lib/returns-create";

export const dynamic = "force-dynamic";

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("returns");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const scope = companyScopeFilter(user as CompanyScopedActor);
    const params = new URL(request?.url ?? "http://localhost/api/returns").searchParams;
    const requestedCompany = (params.get("companyId") ?? params.get("company") ?? "").trim();
    const companyFilter = scope ?? (requestedCompany || null);
    const customerFilter = (params.get("customer") ?? "").trim();
    const supplierFilter = (params.get("supplier") ?? "").trim();
    const returns = await prisma.returnTransaction.findMany({
      where: {
        ...(companyFilter ? { companyId: companyFilter } : {}),
        ...(customerFilter ? { customerId: customerFilter } : {}),
        ...(supplierFilter ? { supplierId: supplierFilter } : {}),
      },
      include: {
        company: true,
        customer: true,
        supplier: true,
        product: true,
        warehouse: true,
        salesOrder: { select: { id: true, invoiceNumber: true, total: true, paidAmount: true, creditUsed: true } },
        salesOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
        purchaseOrder: { select: { id: true, orderNumber: true, total: true, paidAmount: true } },
        purchaseOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(returns);
  } catch (error) {
    console.error("Failed to fetch return transactions:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}


/**
 * Creating a return is the whole action: the stock, the money and the entry
 * move with it. The approval logic lives in the return's own route, so it is
 * called here instead of being copied — one implementation, one behaviour.
 * If it fails, the return stays PENDING with a warning rather than pretending
 * it was applied.
 */
async function applyReturnNow(
  request: Request,
  id: string,
  body: Record<string, unknown>,
): Promise<{ applied: boolean; warning?: string }> {
  try {
    const { PUT } = await import("./[id]/route");
    const origin = new URL(request.url).origin;
    const res = await PUT(
      new Request(`${origin}/api/returns/${id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "APPROVED",
          confirmInsufficientBalance: body.confirmInsufficientBalance === true,
          insufficientBalanceReason:
            typeof body.insufficientBalanceReason === "string" ? body.insufficientBalanceReason : undefined,
        }),
      }),
      { params: Promise.resolve({ id }) },
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      return { applied: false, warning: data?.error ?? "المرتجع اتسجل بس محتاج تأكيد لتنفيذ أثره." };
    }
    return { applied: true };
  } catch (error) {
    console.error("[returns:POST] auto-approve failed:", error);
    return { applied: false, warning: "المرتجع اتسجل بس محتاج تأكيد لتنفيذ أثره." };
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("returns", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    if (Array.isArray(body.items)) {
      return await createSimpleReturns(body as Record<string, unknown>, actor as CompanyScopedActor);
    }

    const { type, salesOrderId, salesOrderItemId, quantity, reason } = body;

    if (!type) {
      return NextResponse.json(
        { error: "نوع المرتجع مطلوب", code: "RETURN_TYPE_REQUIRED" },
        { status: 400 }
      );
    }

    if (type !== "SALE_RETURN" && type !== "PURCHASE_RETURN") {
      return NextResponse.json(
        { error: "نوع المرتجع غير صالح", code: "INVALID_RETURN_TYPE" },
        { status: 400 }
      );
    }

    if (type === "SALE_RETURN") {
      if (!salesOrderId || !salesOrderItemId) {
        return NextResponse.json(
          { error: "اختيار فاتورة البيع والمنتج مطلوب", code: "SALE_ORDER_REQUIRED" },
          { status: 400 }
        );
      }

      const normalizedQty = Number(quantity);
      if (!Number.isInteger(normalizedQty) || normalizedQty <= 0) {
        return NextResponse.json(
          { error: "الكمية يجب أن تكون عددًا صحيحًا أكبر من صفر", code: "INVALID_QUANTITY" },
          { status: 400 }
        );
      }

      const salesOrder = await prisma.salesOrder.findUnique({
        where: { id: salesOrderId },
        include: {
          items: { include: { product: true } },
          company: { select: { id: true, name: true, nameAr: true } },
          customer: { select: { id: true, name: true } },
        },
      });

      if (!salesOrder) {
        return NextResponse.json(
          { error: "فاتورة البيع غير موجودة", code: "SALE_ORDER_NOT_FOUND" },
          { status: 404 }
        );
      }
      if (!canActOnCompany(actor as CompanyScopedActor, salesOrder.companyId)) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }

      const salesItem = salesOrder.items.find((i) => i.id === salesOrderItemId);
      if (!salesItem) {
        return NextResponse.json(
          { error: "المنتج غير موجود في فاتورة البيع", code: "SALE_ITEM_NOT_FOUND" },
          { status: 404 }
        );
      }

      const existingReturns = await prisma.returnTransaction.findMany({
        where: {
          salesOrderId,
          salesOrderItemId,
          status: { notIn: ["REJECTED", "REVERSED"] },
        },
      });
      const totalReturned = existingReturns.reduce((sum, r) => sum + r.quantity, 0);
      const availableToReturn = salesItem.quantity - totalReturned;

      if (normalizedQty > availableToReturn) {
        return NextResponse.json(
          {
            error: `الكمية المطلوبة (${normalizedQty}) تتجاوز الكمية المتاحة للمرتجع (${availableToReturn})`,
            code: "EXCEEDED_RETURNABLE_QUANTITY",
          },
          { status: 400 }
        );
      }

      // The goods go back to the store the sold line left from. Only a line
      // written before lines carried a warehouse falls back to the main one.
      const soldLineWarehouseId = (salesItem as { warehouseId?: string | null }).warehouseId ?? null;
      const warehouse = soldLineWarehouseId
        ? { id: soldLineWarehouseId }
        : await prisma.warehouse.findFirst({
            where: { companyId: salesOrder.companyId, isMain: true },
            select: { id: true },
          });

      if (!warehouse) {
        return NextResponse.json(
          { error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" },
          { status: 400 }
        );
      }

      // A returned unit is worth its share of the net invoice plus its share of
      // the tax, not the raw list price: the customer is credited what they were
      // charged for that unit, and the output tax is reversed with it.
      const returnedValue = returnValueForLine(salesOrder, salesItem.id, normalizedQty);
      const unitPrice = returnedValue ? returnedValue.unitPrice : salesItem.unitPrice;
      const total = returnedValue ? returnedValue.total : Number((normalizedQty * unitPrice).toFixed(2));

      const returnRecord = await auditTransaction(async (tx) => {
        const returnNumber = await nextDocumentNumber(tx, "RETURN");
        return tx.returnTransaction.create({
          data: {
            returnNumber,
            companyId: salesOrder.companyId,
            type: "SALE_RETURN",
            salesOrderId,
            salesOrderItemId,
            priceTier: null,
            warehouseId: warehouse.id,
            customerId: salesOrder.customerId,
            productId: salesItem.productId,
            quantity: normalizedQty,
            unitPrice,
            total,
            reason: reason || null,
            status: "PENDING",
          },
        });
      });

      const full = await prisma.returnTransaction.findUnique({
        where: { id: returnRecord.id },
        include: {
          company: true,
          customer: true,
          product: true,
          warehouse: true,
          salesOrder: { select: { id: true, invoiceNumber: true, total: true, paidAmount: true, creditUsed: true } },
          salesOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
        },
      });

      const saleApplied = await applyReturnNow(request, returnRecord.id, body as Record<string, unknown>);
      const saleAfter = await prisma.returnTransaction.findUnique({
        where: { id: returnRecord.id },
        include: {
          company: true,
          customer: true,
          product: true,
          warehouse: true,
          salesOrder: { select: { id: true, invoiceNumber: true, total: true, paidAmount: true, creditUsed: true } },
          salesOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
        },
      });
      return NextResponse.json({ ...(saleAfter ?? full), appliedNow: saleApplied.applied, warning: saleApplied.warning }, { status: 201 });
    }

    if (type === "PURCHASE_RETURN") {
      const { purchaseOrderId, purchaseOrderItemId } = body;
      if (!purchaseOrderId || !purchaseOrderItemId) {
        return NextResponse.json(
          { error: "اختيار فاتورة الشراء والمنتج مطلوب", code: "PURCHASE_ORDER_REQUIRED" },
          { status: 400 }
        );
      }

      const normalizedQty = Number(quantity);
      if (!Number.isInteger(normalizedQty) || normalizedQty <= 0) {
        return NextResponse.json(
          { error: "الكمية يجب أن تكون عددًا صحيحًا أكبر من صفر", code: "INVALID_QUANTITY" },
          { status: 400 }
        );
      }

      const purchaseOrder = await prisma.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        include: {
          items: { include: { product: true } },
          company: { select: { id: true, name: true, nameAr: true } },
          supplier: { select: { id: true, name: true } },
        },
      });

      if (!purchaseOrder) {
        return NextResponse.json(
          { error: "فاتورة الشراء غير موجودة", code: "PURCHASE_ORDER_NOT_FOUND" },
          { status: 404 }
        );
      }
      if (!canActOnCompany(actor as CompanyScopedActor, purchaseOrder.companyId)) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }

      const purchaseItem = purchaseOrder.items.find((i) => i.id === purchaseOrderItemId);
      if (!purchaseItem) {
        return NextResponse.json(
          { error: "المنتج غير موجود في فاتورة الشراء", code: "PURCHASE_ITEM_NOT_FOUND" },
          { status: 404 }
        );
      }

      const existingReturns = await prisma.returnTransaction.findMany({
        where: {
          purchaseOrderId,
          purchaseOrderItemId,
          status: { notIn: ["REJECTED", "REVERSED"] },
        },
      });
      const totalReturned = existingReturns.reduce((sum, r) => sum + r.quantity, 0);
      const availableToReturn = purchaseItem.quantity - totalReturned;

      if (normalizedQty > availableToReturn) {
        return NextResponse.json(
          {
            error: `الكمية المطلوبة (${normalizedQty}) تتجاوز الكمية المتاحة للمرتجع (${availableToReturn})`,
            code: "EXCEEDED_RETURNABLE_QUANTITY",
          },
          { status: 400 }
        );
      }

      // The goods leave the store the purchase line was received into; a line
      // written before lines carried a warehouse falls back to the main one.
      const receivedLineWarehouseId = (purchaseItem as { warehouseId?: string | null }).warehouseId ?? null;
      const warehouse = receivedLineWarehouseId
        ? { id: receivedLineWarehouseId }
        : await prisma.warehouse.findFirst({
            where: { companyId: purchaseOrder.companyId, isMain: true },
            select: { id: true },
          });

      if (!warehouse) {
        return NextResponse.json(
          { error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" },
          { status: 400 }
        );
      }

      const unitPrice = purchaseItem.unitPrice;
      const total = Number((normalizedQty * unitPrice).toFixed(2));

      const returnRecord = await auditTransaction(async (tx) => {
        const returnNumber = await nextDocumentNumber(tx, "RETURN");
        return tx.returnTransaction.create({
          data: {
            returnNumber,
            companyId: purchaseOrder.companyId,
            type: "PURCHASE_RETURN",
            purchaseOrderId,
            purchaseOrderItemId,
            priceTier: null,
            warehouseId: warehouse.id,
            supplierId: purchaseOrder.supplierId,
            productId: purchaseItem.productId,
            quantity: normalizedQty,
            unitPrice,
            total,
            reason: reason || null,
            status: "PENDING",
          },
        });
      });

      const full = await prisma.returnTransaction.findUnique({
        where: { id: returnRecord.id },
        include: {
          company: true,
          supplier: true,
          product: true,
          warehouse: true,
          purchaseOrder: { select: { id: true } },
          purchaseOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
        },
      });

      const purchaseApplied = await applyReturnNow(request, returnRecord.id, body as Record<string, unknown>);
      const purchaseAfter = await prisma.returnTransaction.findUnique({
        where: { id: returnRecord.id },
        include: {
          company: true,
          supplier: true,
          product: true,
          warehouse: true,
          purchaseOrder: { select: { id: true } },
          purchaseOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
        },
      });
      return NextResponse.json({ ...(purchaseAfter ?? full), appliedNow: purchaseApplied.applied, warning: purchaseApplied.warning }, { status: 201 });
    }

    return NextResponse.json({ error: "نوع المرتجع غير صالح", code: "INVALID_RETURN_TYPE" }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      return NextResponse.json({ error: "الكمية المتاحة في المخزون لا تكفي لهذا المرتجع — لا يُسمح برصيد سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHART_MISSING") {
      return NextResponse.json({ error: "حساب الصندوق (1001) غير موجود لهذه الشركة", code: "ACCOUNT_CHART_MISSING" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "NO_WAREHOUSE") {
      return NextResponse.json({ error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" }, { status: 400 });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[returns:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
