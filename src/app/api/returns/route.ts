import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { nextDocumentNumber } from "@/lib/document-number";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { allocateReturnAcrossLines, returnSourceLines } from "@/lib/return-warehouse";
import { returnValueForLine } from "@/lib/sales-return-value";

export const dynamic = "force-dynamic";

interface SimpleReturnItem {
  productId: string;
  quantity: number;
  unitPrice: number;
}

interface InvoiceItemBase {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
}

interface InvoiceReturnBase {
  productId: string;
  quantity: number;
}

interface InvoiceItemInfo {
  id: string;
  unitPrice: number;
  remainingQty: number;
}

/**
 * Merge duplicate invoice lines per product, then subtract everything already
 * returned against the invoice so the caller can only return what is left.
 */
function buildInvoiceItemMap(
  items: InvoiceItemBase[],
  returns: InvoiceReturnBase[]
): Map<string, InvoiceItemInfo> {
  const soldByProduct = new Map<string, { id: string; unitPrice: number; quantity: number }>();
  for (const item of items) {
    const prev = soldByProduct.get(item.productId);
    if (prev) {
      prev.quantity += item.quantity;
    } else {
      soldByProduct.set(item.productId, {
        id: item.id,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      });
    }
  }

  const returnedByProduct = new Map<string, number>();
  for (const ret of returns) {
    returnedByProduct.set(ret.productId, (returnedByProduct.get(ret.productId) ?? 0) + ret.quantity);
  }

  const map = new Map<string, InvoiceItemInfo>();
  for (const [productId, info] of soldByProduct) {
    const alreadyReturned = returnedByProduct.get(productId) ?? 0;
    map.set(productId, {
      id: info.id,
      unitPrice: info.unitPrice,
      remainingQty: Math.max(0, info.quantity - alreadyReturned),
    });
  }
  return map;
}

async function createSimpleReturns(body: Record<string, unknown>, actor: CompanyScopedActor) {
  const companyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
  // One id per save attempt. A return can be several lines, so the first line carries
  // the id: a repeated submit finds those lines instead of making a second return.
  const clientRequestId =
    typeof body.clientRequestId === "string" && body.clientRequestId.trim() ? body.clientRequestId.trim().slice(0, 120) : "";
  const returnInclude = {
    company: true,
    customer: true,
    supplier: true,
    product: true,
    warehouse: true,
  } as const;
  const type = body.type;
  const customerId = typeof body.customerId === "string" ? body.customerId.trim() : "";
  const supplierId = typeof body.supplierId === "string" ? body.supplierId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() || null : null;
  const items = body.items as SimpleReturnItem[];

  if (!companyId) {
    return NextResponse.json({ error: "اختيار الشركة مطلوب", code: "COMPANY_REQUIRED" }, { status: 400 });
  }
  if (type !== "SALE_RETURN" && type !== "PURCHASE_RETURN") {
    return NextResponse.json({ error: "نوع المرتجع غير صالح", code: "INVALID_RETURN_TYPE" }, { status: 400 });
  }
  const salesOrderId = typeof body?.salesOrderId === "string" ? body.salesOrderId.trim() : "";
  const purchaseOrderId = typeof body?.purchaseOrderId === "string" ? body.purchaseOrderId.trim() : "";
  if (type === "SALE_RETURN" && !customerId) {
    return NextResponse.json({ error: "اختيار العميل مطلوب", code: "CUSTOMER_REQUIRED" }, { status: 400 });
  }
  if (type === "SALE_RETURN" && !salesOrderId) {
    return NextResponse.json({ error: "يجب اختيار فاتورة البيع أولاً", code: "SALES_ORDER_REQUIRED" }, { status: 400 });
  }
  if (type === "PURCHASE_RETURN" && !supplierId) {
    return NextResponse.json({ error: "اختيار المورد مطلوب", code: "SUPPLIER_REQUIRED" }, { status: 400 });
  }
  if (type === "PURCHASE_RETURN" && !purchaseOrderId) {
    return NextResponse.json({ error: "يجب اختيار فاتورة الشراء أولاً", code: "PURCHASE_ORDER_REQUIRED" }, { status: 400 });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: "اختيار منتج واحد على الأقل مطلوب", code: "ITEMS_REQUIRED" }, { status: 400 });
  }

  const normalized = items.map((item) => ({
    productId: typeof item?.productId === "string" ? item.productId.trim() : "",
    quantity: Number(item?.quantity),
    unitPrice: Number(item?.unitPrice),
    // The screen lists invoice LINES, not products: one invoice can ship the
    // same product from two stores, and each returned unit has to go back to
    // the store on its own line. When the line is named, use it as given.
    invoiceItemId: (() => {
      const row = item as unknown as { salesOrderItemId?: unknown; purchaseOrderItemId?: unknown };
      if (typeof row.salesOrderItemId === "string" && row.salesOrderItemId.trim()) return row.salesOrderItemId.trim();
      if (typeof row.purchaseOrderItemId === "string" && row.purchaseOrderItemId.trim()) return row.purchaseOrderItemId.trim();
      return "";
    })(),
  }));

  if (normalized.some((item) => !item.productId)) {
    return NextResponse.json({ error: "المنتج مطلوب", code: "PRODUCT_REQUIRED" }, { status: 400 });
  }
  if (normalized.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0)) {
    return NextResponse.json(
      { error: "الكمية يجب أن تكون عددًا صحيحًا أكبر من صفر", code: "INVALID_QUANTITY" },
      { status: 400 }
    );
  }
  if (normalized.some((item) => !Number.isFinite(item.unitPrice) || item.unitPrice < 0)) {
    return NextResponse.json({ error: "السعر غير صالح", code: "INVALID_PRICE" }, { status: 400 });
  }

  const [company, party, warehouse, products] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }),
    type === "SALE_RETURN"
      ? prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } })
      : prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, companyId: true } }),
    prisma.warehouse.findFirst({ where: { companyId, isMain: true }, select: { id: true } }),
    prisma.product.findMany({
      where: { id: { in: normalized.map((item) => item.productId) }, companyId },
      select: { id: true },
    }),
  ]);

  if (!company) {
    return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
  }
  if (!canActOnCompany(actor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!party) {
    return NextResponse.json(
      { error: type === "SALE_RETURN" ? "العميل غير موجود" : "المورد غير موجود", code: "PARTY_NOT_FOUND" },
      { status: 404 }
    );
  }

  if (clientRequestId) {
    const already = await prisma.returnTransaction.findMany({
      where: { companyId, clientRequestId },
      include: returnInclude,
    });
    if (already.length > 0) {
      return NextResponse.json({ ...already[0], items: already, duplicateRequest: true }, { status: 200 });
    }
  }
  if (type === "PURCHASE_RETURN" && "companyId" in party && party.companyId && party.companyId !== companyId) {
    return NextResponse.json({ error: "المورد لا يتبع الشركة المختارة", code: "PARTY_COMPANY_MISMATCH" }, { status: 400 });
  }
  if (!warehouse) {
    return NextResponse.json({ error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" }, { status: 400 });
  }
  const validProductIds = new Set(products.map((p) => p.id));
  if (normalized.some((item) => !validProductIds.has(item.productId))) {
    return NextResponse.json({ error: "أحد المنتجات لا يتبع الشركة المختارة", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
  }

  let invoiceItemMap: Map<string, InvoiceItemInfo> | null = null;
  // The invoice lines themselves (with their stores) and what was already
  // returned against each line, so a return can go back where it came from.
  let orderItems: { id: string; productId: string; quantity: number; warehouseId?: string | null }[] = [];
  const alreadyReturnedByItem = new Map<string, number>();
  // The order itself is needed to value returned units at their share of the
  // invoice discount and tax, not at the raw list price.
  let saleOrderForValue: Parameters<typeof returnValueForLine>[0] | null = null;
  if (type === "SALE_RETURN") {
    const salesOrder = await prisma.salesOrder.findUnique({
      where: { id: salesOrderId },
      include: {
        items: true,
        returns: {
          where: { status: { in: ["PENDING", "APPROVED", "COMPLETED"] } },
          select: { productId: true, quantity: true, salesOrderItemId: true, purchaseOrderItemId: true },
        },
      },
    });
    if (!salesOrder || salesOrder.customerId !== customerId || salesOrder.companyId !== companyId) {
      return NextResponse.json({ error: "فاتورة البيع غير موجودة أو لا تخص هذا العميل", code: "SALES_ORDER_NOT_FOUND" }, { status: 404 });
    }
    saleOrderForValue = salesOrder;
    orderItems = salesOrder.items;
    for (const returned of salesOrder.returns) {
      if (!returned.salesOrderItemId) continue;
      alreadyReturnedByItem.set(
        returned.salesOrderItemId,
        (alreadyReturnedByItem.get(returned.salesOrderItemId) ?? 0) + returned.quantity,
      );
    }
    invoiceItemMap = buildInvoiceItemMap(salesOrder.items, salesOrder.returns);
    for (const item of normalized) {
      const soItem = invoiceItemMap.get(item.productId);
      if (!soItem) {
        return NextResponse.json({ error: "المنتج غير موجود في فاتورة البيع المختارة", code: "ITEM_NOT_IN_INVOICE" }, { status: 400 });
      }
      if (item.quantity > soItem.remainingQty) {
        return NextResponse.json(
          {
            error: `الكمية المرتجعة (${item.quantity}) تتجاوز المتاح من هذه الفاتورة (${soItem.remainingQty})`,
            code: "EXCEEDS_SOLD_QUANTITY",
          },
          { status: 400 }
        );
      }
    }
  }

  if (type === "PURCHASE_RETURN") {
    const purchaseOrder = await prisma.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      include: {
        items: true,
        returns: {
          where: { status: { in: ["PENDING", "APPROVED", "COMPLETED"] } },
          select: { productId: true, quantity: true, salesOrderItemId: true, purchaseOrderItemId: true },
        },
      },
    });
    if (!purchaseOrder || purchaseOrder.supplierId !== supplierId || purchaseOrder.companyId !== companyId) {
      return NextResponse.json({ error: "فاتورة الشراء غير موجودة أو لا تخص هذا المورد", code: "PURCHASE_ORDER_NOT_FOUND" }, { status: 404 });
    }
    orderItems = purchaseOrder.items;
    for (const returned of purchaseOrder.returns) {
      if (!returned.purchaseOrderItemId) continue;
      alreadyReturnedByItem.set(
        returned.purchaseOrderItemId,
        (alreadyReturnedByItem.get(returned.purchaseOrderItemId) ?? 0) + returned.quantity,
      );
    }
    invoiceItemMap = buildInvoiceItemMap(purchaseOrder.items, purchaseOrder.returns);
    for (const item of normalized) {
      const poItem = invoiceItemMap.get(item.productId);
      if (!poItem) {
        return NextResponse.json({ error: "المنتج غير موجود في فاتورة الشراء المختارة", code: "ITEM_NOT_IN_INVOICE" }, { status: 400 });
      }
      if (item.quantity > poItem.remainingQty) {
        return NextResponse.json(
          {
            error: `الكمية المرتجعة (${item.quantity}) تتجاوز المتاح من هذه الفاتورة (${poItem.remainingQty})`,
            code: "EXCEEDS_PURCHASED_QUANTITY",
          },
          { status: 400 }
        );
      }
    }
  }

  let created: { id: string }[];
  try {
  created = await auditTransaction(async (tx) => {
    const rows: { id: string }[] = [];
    for (const [lineIndex, item] of normalized.entries()) {
      const invoiceItem = invoiceItemMap?.get(item.productId);
      // Which store each returned unit came from. One invoice can ship the same
      // product from two stores, so a returned quantity is split across the
      // invoice lines it came from — one return row per store — instead of every
      // unit landing in the company's main warehouse.
      const namedLine = item.invoiceItemId
        ? orderItems.find((line) => line.id === item.invoiceItemId) ?? null
        : null;
      const allocations = namedLine
        ? [{ itemId: namedLine.id, warehouseId: namedLine.warehouseId ?? null, quantity: item.quantity }]
        : allocateReturnAcrossLines(
            returnSourceLines(orderItems, item.productId, alreadyReturnedByItem),
            item.quantity,
          );
      const plan = allocations.length > 0
        ? allocations
        : [{ itemId: invoiceItem?.id ?? "", warehouseId: null, quantity: item.quantity }];
      for (const allocation of plan) {
        const lineItemId = allocation.itemId || invoiceItem?.id || null;
        // A sale return is worth the returned units' share of the net invoice
        // plus their share of the tax; a purchase return keeps the ordered unit
        // price.
        const saleReturnValue =
          type === "SALE_RETURN" && lineItemId && saleOrderForValue
            ? returnValueForLine(saleOrderForValue, lineItemId, allocation.quantity)
            : null;
        const unitPrice = saleReturnValue ? saleReturnValue.unitPrice : invoiceItem ? invoiceItem.unitPrice : item.unitPrice;
        const total = saleReturnValue ? saleReturnValue.total : Number((allocation.quantity * unitPrice).toFixed(2));
        const taxAmount = saleReturnValue ? saleReturnValue.tax : 0;
        const returnNumber = await nextDocumentNumber(tx, "RETURN");
        const row = await tx.returnTransaction.create({
          data: {
            returnNumber,
            companyId,
            clientRequestId: lineIndex === 0 && allocation === plan[0] && clientRequestId ? clientRequestId : null,
            type,
            customerId: type === "SALE_RETURN" ? customerId : null,
            supplierId: type === "PURCHASE_RETURN" ? supplierId : null,
            salesOrderId: type === "SALE_RETURN" ? salesOrderId : null,
            salesOrderItemId: type === "SALE_RETURN" ? lineItemId : null,
            purchaseOrderId: type === "PURCHASE_RETURN" ? purchaseOrderId : null,
            purchaseOrderItemId: type === "PURCHASE_RETURN" ? lineItemId : null,
            productId: item.productId,
            quantity: allocation.quantity,
            unitPrice,
            total,
            taxAmount,
            reason,
            // A new return waits for approval: stock, cash and the customer or
            // supplier balance only move when someone approves it (T11). The
            // approval posts the same effects, and reversing it puts them back.
            status: "PENDING",
            // The store the units actually left from; the main store is only the
            // answer for a line written before lines carried one.
            warehouseId: allocation.warehouseId ?? warehouse.id,
          },
        });
        rows.push(row);
      }
    }
    return rows;
  });
  } catch (error) {
    // Both submits can pass the check and race; the unique index lets one through and
    // the loser answers with the return lines the winner made.
    if (clientRequestId && (error as { code?: string })?.code === "P2002") {
      const raced = await prisma.returnTransaction.findMany({
        where: { companyId, clientRequestId },
        include: returnInclude,
      });
      if (raced.length > 0) {
        return NextResponse.json({ ...raced[0], items: raced, duplicateRequest: true }, { status: 200 });
      }
    }
    throw error;
  }

  const rows = await prisma.returnTransaction.findMany({
    where: { id: { in: created.map((row) => row.id) } },
    include: returnInclude,
  });

  // Every other POST answers with the record it created. A return can be more
  // than one row (one per item), so the caller gets the first row as the record
  // and the rest alongside it, instead of a bare array the client has to guess at.
  return NextResponse.json({ ...rows[0], items: rows }, { status: 201 });
}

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

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
