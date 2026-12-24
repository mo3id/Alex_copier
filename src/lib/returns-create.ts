import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-number";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { allocateReturnAcrossLines, returnSourceLines } from "@/lib/return-warehouse";
import { returnValueForLine } from "@/lib/sales-return-value";

/**
 * Creating a return, moved out of the route so a preview can run it.
 *
 * The preview has to show the numbers the save will write, and the only way to
 * be sure of that is to run the save itself inside a transaction that is rolled
 * back. That needs the creation to take the transaction from its caller, so it
 * lives here and both the route and the preview endpoint call it: the route
 * passes the audit transaction it always used, the preview passes its own.
 *
 * This is a move, not a rewrite: the logic, the order of operations and every
 * message are the ones the route had.
 */

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

type ReturnRow = Awaited<ReturnType<PrismaTx["returnTransaction"]["findMany"]>>[number];

/** How the caller supplies the transaction the creation writes in. */
export type ReturnWriteRunner = <T>(run: (tx: PrismaTx) => Promise<T>) => Promise<T>;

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

export async function createSimpleReturns(
  body: Record<string, unknown>,
  actor: CompanyScopedActor,
  // The route passes the audit transaction it always used; a preview passes the
  // transaction it is going to roll back.
  runWrite: ReturnWriteRunner = (run) => auditTransaction(run),
) {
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

  let created: ReturnRow[];
  try {
  created = await runWrite(async (tx) => {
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
    // The rows are read back inside the transaction that wrote them. A preview
    // never commits, so a read through the global client found nothing and the
    // window showed «إجمالي المرتجع 0.00» over a return worth 500 — the save was
    // right and the window was blind. The transaction's own client is the only
    // one that can see these rows while the preview is still open.
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    return await tx.returnTransaction.findMany({ where: { id: { in: ids } }, include: returnInclude });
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

  // The rows came back from inside the write, so a preview sees exactly what a
  // save would have written instead of an empty list.
  const rows = created;

  // Every other POST answers with the record it created. A return can be more
  // than one row (one per item), so the caller gets the first row as the record
  // and the rest alongside it, instead of a bare array the client has to guess at.
  return NextResponse.json({ ...rows[0], items: rows }, { status: 201 });
}
