import { previewInRollback } from "@/lib/preview";
import { formatNumberAr } from "@/lib/format-number";
import type { PrismaTx } from "@/lib/treasury";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";
import { errorResponse, withApiErrors, authFailure } from "@/lib/api-errors";
import { nextDocumentNumber } from "@/lib/document-number";
import { resolveTaxRate } from "@/lib/vat";
import { getGlobalVatRate } from "@/lib/vat-settings";
import { NextResponse } from "next/server";
import { displayOrderReference } from "@/lib/order-reference";
import { postJournalEntry, resolveAccountId, type JournalLine, AccountingError } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";
import { parseDayStart, parseDayEnd } from "@/lib/date-input";
import { orderByOf, resolveSort } from "@/lib/list-sort";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import { computeCreditSplit, creditUsedNote, salesPaymentNote } from "@/lib/customer-credit";
import { postSaleReceiptToTreasury } from "@/lib/sales-treasury";
import { buildSaleJournalLines } from "@/lib/sales-journal";
import { TreasuryError } from "@/lib/treasury";
import { sanitizePaymentMethod } from "@/lib/payment-method";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

import {
  STOCK_BLOCKED,
  STOCK_CONFIRM_REQUIRED,
  StockShortfall,
  StockShortfallError,
  deductStockForSale,
} from "@/lib/stock-movement-helper";
import { getInventoryPolicy } from "@/lib/services/inventory/inventory-settings-service";
import {
  TradeInValidationError,
  createTradeInItems,
  legacyTradeIns,
  parseTradeIns,
  tradeInCreditTotal,
} from "@/lib/trade-in-items";

/** The columns the sales list can be ordered by. */
const SALE_SORT_FIELDS = ["orderDate", "invoiceNumber", "total", "createdAt"] as const;

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("sales");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));
    // A customer's card links here with ?customer=<id>; the filter belongs in the
    // query so the rows and the count under them come from the same read.
    const customerFilter = (searchParams.get("customer") ?? "").trim();
    // The list is filtered and paged in the database: the page used to download
    // every order and filter it on screen, so the cards above the table counted
    // only the rows the browser had already loaded.
    const q = (searchParams.get("q") ?? "").trim();
    const paymentFilter = (searchParams.get("paymentStatus") ?? "").trim();
    const orderTypeFilter = (searchParams.get("orderType") ?? "").trim();
    const companyFilter = (searchParams.get("company") ?? "").trim();
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    const pageParam = searchParams.get("page");
    const pageSize = Math.min(Math.max(Number(searchParams.get("pageSize") ?? 25) || 25, 5), 200);
    // A bound the screen sent in an unreadable shape is dropped, not turned
    // into an Invalid Date that kills the whole list with a 500.
    const from = parseDayStart(fromParam);
    const to = parseDayEnd(toParam);
    const listWhere = {
      ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      ...(customerFilter ? { customerId: customerFilter } : {}),
      ...(companyFilter ? { companyId: companyFilter } : {}),
      ...(paymentFilter ? { paymentStatus: paymentFilter as never } : {}),
      ...(orderTypeFilter ? { orderType: orderTypeFilter as never } : {}),
      ...(from || to ? { orderDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(q
        ? {
            OR: [
              { invoiceNumber: { contains: q, mode: "insensitive" as const } },
              { id: { contains: q, mode: "insensitive" as const } },
              { customer: { name: { contains: q, mode: "insensitive" as const } } },
              { items: { some: { product: { name: { contains: q, mode: "insensitive" as const } } } } },
            ],
          }
        : {}),
    };
    const paged = Boolean(pageParam);
    const page = Math.max(1, Number(pageParam ?? 1) || 1);

    // The order travels with the request and applies to the whole filtered set
    // before the page window; only a column this list offers is accepted.
    const sort = resolveSort(searchParams, SALE_SORT_FIELDS, { field: "orderDate", dir: "desc" });
    const orderBy = orderByOf(sort, {
      orderDate: { orderDate: "desc" },
      invoiceNumber: { invoiceNumber: "desc" },
      total: { total: "desc" },
      createdAt: { createdAt: "desc" },
    });

    const [sales, invoices, liveSaleReceipts, liveIcTreasuryLegs] = await Promise.all([
      prisma.salesOrder.findMany({
        where: listWhere,
        orderBy: [orderBy, { id: "desc" }],
        ...(paged ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
        // Only what the table and the edit dialog read. The rows used to carry
        // the whole customer, company, engineer, product and trade-in records —
        // including every product's pricing tiers — which is what made a row
        // 2.6 KB and the list 286 KB.
        select: {
          id: true,
          invoiceNumber: true,
          companyId: true,
          customerId: true,
          engineerId: true,
          categoryId: true,
          orderType: true,
          paymentMethod: true,
          paymentStatus: true,
          isTaxInvoice: true,
          status: true,
          creditUsed: true,
          taxRate: true,
          discount: true,
          discountType: true,
          total: true,
          paidAmount: true,
          notes: true,
          orderDate: true,
          createdAt: true,
          tradeInTotal: true,
          customer: { select: { id: true, name: true } },
          company: { select: { id: true, name: true, nameAr: true } },
          engineer: { select: { id: true, name: true } },
          salesCategory: { select: { id: true, name: true } },
          items: {
            select: {
              id: true,
              productId: true,
              quantity: true,
              unitPrice: true,
              discount: true,
              tradeInValue: true,
              product: { select: { id: true, name: true } },
              tradeInProduct: { select: { id: true, name: true, brand: true, condition: true, description: true } },
            },
          },
          tradeInItems: {
            select: {
              id: true,
              productId: true,
              quantity: true,
              unitValue: true,
              serialNumber: true,
              product: { select: { id: true, name: true, brand: true, condition: true, description: true } },
            },
          },
          installments: true,
          returns: { where: { status: { in: ["APPROVED", "COMPLETED"] } }, select: { total: true } },
        },
      }),
      prisma.interCompanyInvoice.findMany({
        select: {
          salesOrderId: true,
          fromCompanyId: true,
          toCompanyId: true,
          total: true,
          invoiceNumber: true,
          internalPaymentMethod: true,
          internalPaidAmount: true,
        },
      }),
      // The treasury each invoice's cash actually landed in, so editing an
      // invoice re-posts the receipt where it came from instead of silently
      // moving the money to the company's default treasury.
      prisma.treasuryTransaction.findMany({
        where: {
          voucherType: "RECEIPT",
          partyType: "CUSTOMER",
          status: "POSTED",
          isDeleted: false,
          reversedTransactionId: null,
          direction: "IN",
        },
        select: { description: true, treasuryId: true, customerId: true, companyId: true },
      }),
      prisma.treasuryTransaction.findMany({
        where: {
          description: { startsWith: "[IC] " },
          isDeleted: false,
          status: "POSTED",
          reversedTransactionId: null,
        },
        select: { description: true, direction: true, companyId: true, treasuryId: true },
      }),
    ]);
    const interMap = new Map(invoices
      .filter((i) => i.salesOrderId)
      .map((i) => [i.salesOrderId, i]));
    const treasureLegsFor = (invoiceNumber: string) =>
      liveIcTreasuryLegs.filter((leg) => leg.description.startsWith(`[IC] ${invoiceNumber} —`));
    const receiptTreasuryFor = (order: { id: string; invoiceNumber?: string | null }) => {
      const refs = [order.invoiceNumber, displayOrderReference(order.id, "SO"), `[${order.id}]`].filter(
        (ref): ref is string => Boolean(ref)
      );
      const hit = liveSaleReceipts.find((row) => refs.some((ref) => row.description.includes(ref)));
      return hit?.treasuryId ?? null;
    };
    const data = sales.map((s) => {
      const invoice = interMap.get(s.id);
      const legs = invoice ? treasureLegsFor(invoice.invoiceNumber) : [];
      const toTreasuryId = legs.find((leg) => leg.direction === "OUT")?.treasuryId ?? null;
      const fromTreasuryId = legs.find((leg) => leg.direction === "IN")?.treasuryId ?? null;
      const { returns, ...order } = s;
      return {
        ...order,
        approvedReturnTotal: returns.reduce((sum, row) => sum + row.total, 0),
        treasuryId: receiptTreasuryFor(s),
        isIntercompany: Boolean(invoice),
        ...(invoice ? {
          interCompanyFromCompanyId: invoice.fromCompanyId,
          interCompanyToCompanyId: invoice.toCompanyId,
          interCompanyTotal: invoice.total,
          interCompanyInvoiceNumber: invoice.invoiceNumber,
          internalPaymentMethod: invoice.internalPaymentMethod,
          internalPaidAmount: invoice.internalPaidAmount,
          interCompanyFromTreasuryId: fromTreasuryId,
          interCompanyToTreasuryId: toTreasuryId,
        } : {}),
      };
    });
    // Without a page parameter the old array shape stays: several screens read
    // this endpoint as a plain list.
    if (!paged) return NextResponse.json(data);
    // The cards describe every order that matches the filter. Summed from the
    // lean columns of the filtered set, not from the page.
    const [total, lean] = await Promise.all([
      prisma.salesOrder.count({ where: listWhere }),
      prisma.salesOrder.findMany({ where: listWhere, select: { total: true, tradeInTotal: true, paymentStatus: true } }),
    ]);
    const totalValue = lean.reduce((sum, row) => sum + Math.max(0, (row.total || 0) - (row.tradeInTotal || 0)), 0);
    const paidCount = lean.filter((row) => row.paymentStatus === "PAID").length;
    return NextResponse.json({
      orders: data,
      total,
      stats: { totalOrders: total, totalValue, paid: paidCount, unpaid: total - paidCount },
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (error) {
    console.error("Sales GET error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

/** The order as the screen expects it back, used by the create path and by a repeated submit. */
const SALE_ORDER_INCLUDE = {
  customer: true,
  company: true,
  engineer: true,
  items: { include: { product: true, tradeInProduct: true } },
  tradeInItems: { include: { product: true } },
  installments: true,
} as const;

type SalesImpactSnapshot = {
  customerName: string;
  customerDebt: number;
  stock: Map<string, { name: string; quantity: number }>;
};

async function salesImpactSnapshot(
  tx: PrismaTx,
  args: { companyId: string; items: { productId: string; quantity: number }[]; customerId: string | null },
): Promise<SalesImpactSnapshot> {
  const customer = args.customerId
    ? await tx.customer.findUnique({ where: { id: args.customerId }, select: { name: true, remainingDebt: true } })
    : null;
  const stock = new Map<string, { name: string; quantity: number }>();
  const ids = [...new Set(args.items.map((item) => item.productId))];
  if (ids.length > 0) {
    const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const rows = await tx.warehouseInventory.findMany({
      where: { productId: { in: ids }, ...(args.companyId ? {} : {}) },
      select: { productId: true, quantity: true },
    });
    const onHand = new Map<string, number>();
    for (const row of rows) onHand.set(row.productId, (onHand.get(row.productId) ?? 0) + Number(row.quantity ?? 0));
    for (const product of products) stock.set(product.id, { name: product.name, quantity: onHand.get(product.id) ?? 0 });
  }
  return {
    customerName: customer?.name ?? "",
    customerDebt: Number(customer?.remainingDebt ?? 0),
    stock,
  };
}

function buildSalesImpact(
  result: {
    order: { invoiceNumber?: string | null; total?: number | null; paidAmount?: number | null } | null;
    before: SalesImpactSnapshot;
    after: SalesImpactSnapshot;
  },
  items: { productId: string; quantity: number }[],
): ImpactPreview {
  const round = (value: number) => Math.round(Number(value ?? 0) * 100) / 100;
  const order = result.order ?? {};
  const effects: ImpactPreview["effects"] = [];
  if (result.before.customerName) {
    effects.push({
      label: `مديونية العميل ${result.before.customerName}`,
      before: round(result.before.customerDebt),
      after: round(result.after.customerDebt),
    });
  }
  for (const [productId, beforeRow] of result.before.stock) {
    const afterRow = result.after.stock.get(productId) ?? beforeRow;
    effects.push({
      label: `مخزون ${beforeRow.name}`,
      before: round(beforeRow.quantity),
      after: round(afterRow.quantity),
    });
  }
  const warnings: string[] = [];
  for (const [productId, afterRow] of result.after.stock) {
    if (afterRow.quantity < 0) {
      const line = items.find((item) => item.productId === productId);
      warnings.push(
        `مخزون ${afterRow.name} هيبقى سالب (${formatNumberAr(round(afterRow.quantity))}) بعد بيع ${formatNumberAr(line?.quantity ?? 0)}.`,
      );
    }
  }
  const total = round(Number(order.total ?? 0));
  const paid = round(Number(order.paidAmount ?? 0));
  return {
    kind: "فاتورة بيع",
    reference: order.invoiceNumber ?? null,
    party: result.before.customerName ? { label: "العميل", name: result.before.customerName } : null,
    amounts: [
      { label: "الإجمالي", value: total, emphasis: true },
      { label: "المدفوع", value: paid },
      { label: "المتبقي", value: round(total - paid) },
    ],
    effects,
    journal: null,
    warnings,
  };
}

/**
 * Is this request the preview, or a save?
 *
 * A preview runs this same handler and rolls the write back. The switch used to
 * be the header alone, which meant a save that somehow carried that header was
 * answered with a rolled-back create — a success message for an invoice that
 * does not exist. Both conditions are now required: the header, and a request
 * that arrived on the preview path. A save posted to /api/sales can never be a
 * preview, whatever headers it carries.
 */
function isImpactPreview(request: Request): boolean {
  if (request.headers.get("x-impact-preview") !== "1") return false;
  try {
    return new URL(request.url).pathname.replace(/\/$/, "").endsWith("/preview");
  } catch {
    return false;
  }
}

async function POST__raw(request: Request) {
  const preview = isImpactPreview(request);
  /** Set once the request names a client id, so the catch can answer a race the same way. */
  let idempotentKey: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("sales", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const { items, installments, tradeIns: rawTradeIns, ...raw } = body;

    // A repeated submit must not create a second invoice: the same form sends
    // the same client id, and the second attempt gets the invoice the first one
    // already made — one invoice, one stock movement, one debt.
    const clientRequestId =
      typeof raw.clientRequestId === "string" && raw.clientRequestId.trim() ? raw.clientRequestId.trim() : null;
    if (clientRequestId && typeof raw.companyId === "string" && raw.companyId) {
      idempotentKey = { companyId: raw.companyId, clientRequestId };
      const already = await prisma.salesOrder.findFirst({
        where: { companyId: raw.companyId, clientRequestId },
        include: SALE_ORDER_INCLUDE,
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true, negativeStockShortfalls: [] }, { status: 200 });
      }
    }

    if (!raw.companyId || !raw.customerId || !raw.orderType || !raw.paymentMethod || !Array.isArray(items) || items.length === 0) {
      // Name the field that is missing instead of listing every requirement:
      // the person filling the form needs the next thing to do, not a checklist.
      const missingField = !raw.companyId
        ? { field: "companyId", label: "الشركة" }
        : !raw.customerId
          ? { field: "customerId", label: "العميل" }
          : !raw.orderType
            ? { field: "orderType", label: "نوع الفاتورة" }
            : !raw.paymentMethod
              ? { field: "paymentMethod", label: "طريقة الدفع" }
              : { field: "items", label: "بند واحد على الأقل" };
      return NextResponse.json(
        {
          error: `أكمل ${missingField.label} الأول، وبعدها احفظ الفاتورة.`,
          code: "SALE_FIELDS_REQUIRED",
          fieldErrors: { [missingField.field]: `مطلوب: ${missingField.label}` },
        },
        { status: 400 }
      );
    }

    // The value, not just the presence. A wrong invoice type used to reach the
    // database, come back as a Prisma error, and surface as the generic
    // "check the fields" message with no field named.
    const SALE_ORDER_TYPES = ["MACHINE_SALE", "SPARE_PART_SALE"];
    if (!SALE_ORDER_TYPES.includes(String(raw.orderType))) {
      return NextResponse.json(
        {
          error: "نوع الفاتورة غير معروف — اختار «بيع ماكينة» أو «بيع قطعة غيار».",
          code: "INVALID_ORDER_TYPE",
          fieldErrors: { orderType: "مطلوب: بيع ماكينة أو بيع قطعة غيار" },
        },
        { status: 400 },
      );
    }
    const SALE_PAYMENT_METHODS = ["CASH", "CREDIT"];
    if (!SALE_PAYMENT_METHODS.includes(String(raw.paymentMethod))) {
      return NextResponse.json(
        {
          error: "طريقة الدفع غير معروفة — اختار كاش أو أجل.",
          code: "INVALID_PAYMENT_METHOD",
          fieldErrors: { paymentMethod: "مطلوب: كاش أو أجل" },
        },
        { status: 400 },
      );
    }

    if (!raw.orderDate || isNaN(new Date(raw.orderDate).getTime())) {
      return NextResponse.json({ error: "تاريخ الطلب غير صالح", code: "INVALID_ORDER_DATE" }, { status: 400 });
    }

    const defaultVatRate = raw.isTaxInvoice ? await getGlobalVatRate() : undefined;
    const resolvedTaxRate = resolveTaxRate(raw.isTaxInvoice, raw.taxRate, defaultVatRate);
    const engineerId = typeof raw.engineerId === "string" && raw.engineerId.trim() ? raw.engineerId : null;
    if (items.some((item: { productId?: string; quantity?: number; unitPrice?: number }) => !item.productId || !Number.isInteger(item.quantity) || (item.quantity ?? 0) <= 0 || !Number.isFinite(item.unitPrice) || (item.unitPrice ?? -1) < 0)) {
      return NextResponse.json({ error: "بنود البيع غير صالحة", code: "INVALID_SALE_ITEMS" }, { status: 400 });
    }

    // A line at zero price is allowed only when the caller says so. Without
    // this a whole invoice could be saved for 0 ج.م with no warning at all.
    const zeroPriceLines = items.filter((item: { unitPrice?: number }) => Number(item.unitPrice) === 0);
    if (zeroPriceLines.length > 0 && raw.confirmZeroPrice !== true) {
      return NextResponse.json(
        {
          error: "فيه بند بسعر صفر. أكّد الحفظ بسعر صفر لو ده مقصود.",
          code: "ZERO_PRICE_CONFIRMATION_REQUIRED",
          zeroPriceLines: zeroPriceLines.length,
        },
        { status: 409 },
      );
    }

    const companyId = String(raw.companyId).trim();
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "غير مصرح لك بالعمل على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    const customerId = String(raw.customerId).trim();
    const orderType = String(raw.orderType).trim() as "MACHINE_SALE" | "SPARE_PART_SALE";
    const paymentMethod = sanitizePaymentMethod(raw.paymentMethod);
    if (!paymentMethod) {
      return NextResponse.json({ error: "طريقة الدفع غير صالحة (كاش أو أجل فقط)", code: "INVALID_PAYMENT_METHOD" }, { status: 400 });
    }
    const notes = raw.notes ? String(raw.notes) : null;
    const discountVal = Math.max(0, Number(raw.discount) || 0);
    const discountType = (raw.discountType === "PERCENTAGE" ? "PERCENTAGE" : "FIXED") as "FIXED" | "PERCENTAGE";
    const isTaxInvoice = Boolean(raw.isTaxInvoice);

    const subtotal = items.reduce(
      (sum: number, item: { quantity: number; unitPrice: number; discount?: number }) =>
        sum + item.quantity * item.unitPrice - Math.min(item.discount ?? 0, item.quantity * item.unitPrice),
      0
    );
    // A discount bigger than the lines used to be clamped to them: the invoice
    // saved at 0, still carried the 5,000 in `discount`, and the stock left the
    // warehouse as if the sale had happened. A discount that large is a typo or
    // a mistake, so it is refused with both numbers instead of silently eaten.
    if (discountType === "PERCENTAGE" && discountVal > 100) {
      return NextResponse.json(
        { error: `نسبة الخصم ${discountVal}% أكبر من 100% — قلّلها أو شيلها.`, code: "INVALID_DISCOUNT" },
        { status: 400 },
      );
    }
    if (discountType === "FIXED" && discountVal > subtotal + 0.005) {
      return NextResponse.json(
        {
          error: `الخصم ${(Math.round(discountVal * 100) / 100).toFixed(2)} ج.م أكبر من إجمالي البنود ${(Math.round(subtotal * 100) / 100).toFixed(2)} ج.م — قلّل الخصم أو شيله.`,
          code: "DISCOUNT_EXCEEDS_TOTAL",
          discount: Math.round(discountVal * 100) / 100,
          subtotal: Math.round(subtotal * 100) / 100,
        },
        { status: 400 },
      );
    }
    const orderDiscount = discountType === "PERCENTAGE" ? subtotal * discountVal / 100 : discountVal;
    const taxable = subtotal - orderDiscount;
    const total = Math.round((taxable + taxable * Math.max(0, resolvedTaxRate) / 100) * 100) / 100;

    // Returned items are order-level lines, so many of them can be exchanged
    // for many received lines. Older invoices sent one `tradeIn` per line —
    // still accepted as a one-unit fallback.
    let tradeIns;
    try {
      tradeIns = parseTradeIns(rawTradeIns);
      if (tradeIns.length === 0) {
        tradeIns = legacyTradeIns(items as Array<{ tradeIn?: { name?: string; brand?: string; condition?: string; value?: number; serialNumber?: string } }>);
      }
    } catch (error) {
      if (error instanceof TradeInValidationError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
      }
      throw error;
    }
    // Trade-in value (قيمة الاستبدال) is customer coverage toward the invoice:
    // it reduces what the customer still owes, exactly like cash.
    const tradeInVal = tradeInCreditTotal(tradeIns);

    const [company, customer] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }),
      prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, remainingDebt: true } }),
    ]);
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }

    // Partial upfront payment is only allowed for non-CASH orders and must not
    // exceed the order total. If the customer has money under their account
    // (رصيد تحت الحساب), that credit is consumed FIRST automatically and the
    // given upfront amount is treated as cash paying on top of the credit.
    // A trade-in value covers part of the invoice before any of the above.
    const creditSplit = computeCreditSplit(total, customer.remainingDebt ?? 0, Number(raw.paidAmount) || 0, paymentMethod, tradeInVal);
    const initialPaidAmount = creditSplit.paidAmount;
    if (engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: engineerId }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }
    const productIds = items.map((item: { productId: string }) => item.productId);
    const distinctProducts = new Set(productIds);
    const foundProducts = await prisma.product.count({ where: { id: { in: productIds }, companyId } });
    if (foundProducts !== distinctProducts.size) {
      return NextResponse.json({ error: "منتج غير موجود في سجل المنتجات لهذه الشركة", code: "PRODUCT_NOT_FOUND" }, { status: 400 });
    }

    const warehouse = await prisma.warehouse.findFirst({
      where: { companyId, isMain: true },
      select: { id: true },
    });
    if (!warehouse) {
      return NextResponse.json(
        { error: "لا يوجد مستودع رئيسي لهذه الشركة — لا يمكن إنشاء الفاتورة دون خصم من المخزون", code: "NO_MAIN_WAREHOUSE" },
        { status: 400 }
      );
    }

    // Each line may name its own warehouse: one invoice can ship from more than
    // one store. A line that names none goes to the company's main warehouse,
    // which is where every line was posted before lines carried a warehouse.
    const requestedWarehouseIds = [
      ...new Set(
        (items as { warehouseId?: string | null }[])
          .map((item) => (typeof item.warehouseId === "string" && item.warehouseId ? item.warehouseId : ""))
          .filter(Boolean),
      ),
    ];
    if (requestedWarehouseIds.length > 0) {
      const owned = await prisma.warehouse.findMany({
        where: { id: { in: requestedWarehouseIds }, companyId, isActive: true },
        select: { id: true },
      });
      if (owned.length !== requestedWarehouseIds.length) {
        return NextResponse.json(
          {
            error: "المستودع المختار لا يتبع هذه الشركة أو غير نشط — اختر مستودعاً من نفس الشركة.",
            code: "WAREHOUSE_NOT_IN_COMPANY",
          },
          { status: 400 },
        );
      }
    }
    const lineWarehouseIds = (items as { warehouseId?: string | null }[]).map((item) =>
      typeof item.warehouseId === "string" && item.warehouseId ? item.warehouseId : warehouse.id,
    );

    // Read once, before the transaction: the sale's cost of goods sold comes
    // from these purchase prices.
    const costRows = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, purchasePrice: true },
    });
    const costById = new Map(costRows.map((row) => [row.id, Number(row.purchasePrice ?? 0)]));

    // Hoisted out of the transaction so the response can tell the client which
    // items were recorded below zero (the UI acknowledges the deficit).
    let acceptedShortfalls: StockShortfall[] = [];

    // The order is logged inside its own transaction, so a rollback leaves no
    // log row and a commit always has one.
    claimAudit("SalesOrder");

    const runCreate = async (tx: PrismaTx) => {
      // The negative-stock policy is read here, inside the transaction that
      // moves the stock, and the client's confirmation flag is honoured only
      // against it — a browser cannot opt the company in on its own.
      const policy = await getInventoryPolicy(companyId, tx);
      const confirmed = raw.allowNegativeStock === true;
      // One deduction per warehouse, so the guard reads the balance of the store
      // the line actually names — a sale is refused when that store is short
      // even if another one is full.
      const linesByWarehouse = new Map<string, { productId: string; quantity: number }[]>();
      (items as { productId: string; quantity: number }[]).forEach((item, index) => {
        const warehouseId = lineWarehouseIds[index];
        const list = linesByWarehouse.get(warehouseId) ?? [];
        list.push({ productId: item.productId, quantity: item.quantity });
        linesByWarehouse.set(warehouseId, list);
      });
      const shortfalls: StockShortfall[] = [];
      for (const [warehouseId, lines] of linesByWarehouse) {
        try {
          shortfalls.push(...(await deductStockForSale(tx, { warehouseId, lines, policy, confirmed })));
        } catch (error) {
          // The refusal has to name the store: with more than one warehouse the
          // same product can be short in one and plentiful in another.
          if (error instanceof StockShortfallError && error.code === STOCK_BLOCKED) {
            const store =
              typeof tx.warehouse?.findUnique === "function"
                ? await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { name: true } })
                : null;
            const first = error.shortfalls[0];
            const detail = first
              ? `«${store?.name ?? ""}»: ${first.productName} — المطلوب ${first.requested} والمتاح ${first.available}`
              : `«${store?.name ?? ""}»`;
            throw new Error(`${STOCK_BLOCKED}::${detail}`);
          }
          throw error;
        }
      }
      acceptedShortfalls = shortfalls;
      const shortfallNote =
        shortfalls.length > 0
          ? ` — عجز مخزون: ${shortfalls.map((s) => `${s.productName} (${s.resultingBalance})`).join("، ")}`
          : "";

      // Installment selling is not used: sales are cash or credit. The sheet
      // that used to send `installments` no longer exists, so this path is gone
      // with it. The Installment table stays for the reports that still read it.

      // Every invoice gets the next number in the year's sales series, so the
      // accountant can quote it in the tax return instead of an internal id.
      const invoiceNumber = await nextDocumentNumber(tx as never, "SALE", new Date(raw.orderDate));

      const order = await tx.salesOrder.create({
        data: {
          invoiceNumber,
          ...(idempotentKey ? { clientRequestId: idempotentKey.clientRequestId } : {}),
          companyId,
          customerId,
          engineerId,
          status: "CONFIRMED",
          categoryId: typeof raw.categoryId === "string" && raw.categoryId ? raw.categoryId : null,
          orderType,
          paymentMethod,
          notes,
          discount: discountVal,
          discountType,
          taxRate: resolvedTaxRate,
          isTaxInvoice,
          total,
          paidAmount: initialPaidAmount,
          creditUsed: creditSplit.creditUsed,
          // A zero invoice collected nothing, whatever the payment method says.
          paymentStatus:
            total > 0 && (paymentMethod === "CASH" || initialPaidAmount >= total)
              ? "PAID"
              : initialPaidAmount > 0
                ? "PARTIAL"
                : "PENDING",
          tradeInTotal: 0,
          orderDate: new Date(raw.orderDate),
        },
      });

      await recordAudit(tx, { entity: "SalesOrder", entityId: order.id, action: "CREATE", after: order });

      // Update the customer balance:
      // - unpaid => new debt (totalDebt + remainingDebt)
      // - creditUsed => money under the customer's account consumed by this invoice
      //   (raises remainingDebt back toward zero, since the credit is being used)
      const remainingDelta = creditSplit.unpaid + creditSplit.creditUsed;
      if (remainingDelta > 0 || creditSplit.unpaid > 0) {
        await tx.customer.update({
          where: { id: customerId },
          data: {
            ...(creditSplit.unpaid > 0 ? { totalDebt: { increment: creditSplit.unpaid } } : {}),
            ...(remainingDelta > 0 ? { remainingDebt: { increment: remainingDelta } } : {}),
          },
        });

        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId, companyId } },
          update: { balance: { increment: remainingDelta } },
          create: { customerId, companyId, balance: remainingDelta },
        });
      }

      // Returned items are order-level lines: N returned items can be swapped
      // for N received lines without pairing them one by one.
      const tradeInTotal = await createTradeInItems({
        tx,
        orderId: order.id,
        companyId,
        warehouseId: warehouse.id,
        orderType,
        items: tradeIns,
      });

      const orderLines = items as {
        productId: string;
        quantity: number;
        unitPrice: number;
        discount?: number;
      }[];
      for (const [index, item] of orderLines.entries()) {
        const lineWarehouseId = lineWarehouseIds[index];
        await tx.salesOrderItem.create({
          data: {
            salesOrderId: order.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: Math.min(item.discount ?? 0, item.quantity * item.unitPrice),
            warehouseId: lineWarehouseId,
            // The cost this line posts to COGS, kept on the line so a return can
            // reverse exactly what was posted instead of today's purchase price.
            unitCost: costById.get(item.productId) ?? 0,
          },
        });

        await tx.stockMovement.create({
          data: {
            warehouseId: lineWarehouseId,
            productId: item.productId,
            quantity: item.quantity,
            movementType: "SALE_OUT",
            referenceId: order.id,
            notes: `بيع — ${orderType} — ${order.id}${shortfallNote}`,
          },
        });
      }

      if (tradeInTotal > 0) {
        await tx.salesOrder.update({
          where: { id: order.id },
          data: { tradeInTotal },
        });
      }

      // Record how the invoice was covered so the statement shows it clearly:
      // the part paid from the customer's under-account money + any upfront cash.
      if (creditSplit.creditUsed > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId,
            amount: creditSplit.creditUsed,
            paymentDate: new Date(raw.orderDate),
            notes: salesPaymentNote(order.id, creditUsedNote(order.id)),
          },
        });
      }

      if (paymentMethod !== "CASH" && creditSplit.cashUpfront > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId,
            amount: creditSplit.cashUpfront,
            paymentDate: new Date(raw.orderDate),
            notes: salesPaymentNote(order.id, "دفع مبدئي"),
          },
        });
      }

      if (creditSplit.cashUpfront > 0) {
        await postSaleReceiptToTreasury(tx as never, {
          companyId,
          // The saved order's customer, not the request's: a walk-in sale sent
          // without a customer left the receipt with no party at all, so the
          // treasury statement could not say who paid.
          customerId: order.customerId ?? customerId,
          orderId: order.id,
          invoiceNumber: order.invoiceNumber,
          amount: creditSplit.cashUpfront,
          transactionDate: new Date(raw.orderDate),
          actorId: actor.id,
          treasuryId: typeof raw.treasuryId === "string" ? raw.treasuryId : null,
        });
      }

      // The sale and its ledger entry land together: a receivable (or the cash
      // that was actually taken), revenue for the net, and the output VAT.
      {
        const taxAmount = Math.round((total - taxable) * 100) / 100;
        // A trade-in pays part of the invoice with goods, not cash: the money
        // that actually arrived is the invoice minus the trade-in value, and
        // the goods taken in are inventory we now hold.
        const lines: JournalLine[] = await buildSaleJournalLines(tx, {
          companyId,
          total,
          taxable,
          tradeInValue: order.tradeInTotal,
          paymentMethod,
          cashUpfront: creditSplit.cashUpfront,
          items: items as { productId: string; quantity: number }[],
          costById,
        });

        // One order, one entry. A retried save or a second confirmation used to
        // post a second entry for the same order, which doubled the receivable;
        // older rows carry the reference under two spellings, so both are
        // checked before posting.
        const alreadyPosted = await tx.journalEntry.count({
          where: {
            companyId,
            referenceId: order.id,
            referenceType: { in: ["SALES_ORDER", "SalesOrder"] },
          },
        });
        if (!alreadyPosted) {
          await postJournalEntry(tx, {
            companyId,
            date: new Date(raw.orderDate),
            // The ledger has to name the invoice the accountant can search for.
            // The internal reference (SO-M90A6HIX) is a fallback for orders that
            // predate invoice numbers, not the label every new entry carries.
            description: `فاتورة بيع ${order.invoiceNumber || displayOrderReference(order.id, "SO")}`,
            referenceType: "SALES_ORDER",
            referenceId: order.id,
            lines,
          });
        }
      }

      // Recalculate payment status after all mutations
      await recalculatePaymentStatus(tx, order.id);

      const finalOrder = await tx.salesOrder.findUnique({
        where: { id: order.id },
        include: {
          customer: true,
          company: true,
          engineer: true,
          items: { include: { product: true, tradeInProduct: true } },
          tradeInItems: { include: { product: true } },
          installments: true,
        },
      });

      return finalOrder;
    };

    if (preview) {
      const impact = await previewInRollback(async (tx) => {
        const before = await salesImpactSnapshot(tx, { companyId, items, customerId: raw.customerId ?? null });
        const order = await runCreate(tx);
        const after = await salesImpactSnapshot(tx, { companyId, items, customerId: raw.customerId ?? null });
        return { order, before, after };
      });
      return NextResponse.json(buildSalesImpact(impact, items));
    }

    const salesOrder = await auditTransaction(runCreate, { maxWait: 10000, timeout: 60000 });

    // The order plus the deficits it was allowed to create, so the UI can say
    // "recorded at -3" rather than implying the stock was there.
    return NextResponse.json(
      { ...salesOrder, negativeStockShortfalls: acceptedShortfalls },
      { status: 201 },
    );
  } catch (error) {
    // Two identical submits can both pass the check above and race to insert.
    // The unique index lets only one through; the loser answers with the order
    // the winner created instead of a database error.
    if (idempotentKey && (error as { code?: string })?.code === "P2002") {
      const already = await prisma.salesOrder.findFirst({
        where: idempotentKey,
        include: SALE_ORDER_INCLUDE,
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true, negativeStockShortfalls: [] }, { status: 200 });
      }
    }
    // A company without a chart of accounts used to answer 500 here. The sale
    // cannot post without its accounts, so say which step opens the way.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof StockShortfallError) {
      // The two answers are deliberately distinct. BLOCKED means the company
      // has not opted in and the numbers must not change. CONFIRM_REQUIRED
      // means the sale is allowed but the user has not yet seen what the
      // balance will become — so the shortfalls travel with the response and
      // the client resubmits with allowNegativeStock.
      if (error.code === STOCK_CONFIRM_REQUIRED) {
        return NextResponse.json(
          {
            // A question, not a statement: the sale is not saved yet. The client
            // shows the per-item numbers and replays the same payload with
            // allowNegativeStock once the user says yes.
            error: "الكمية المطلوبة أكبر من المتاح — متأكد من البيع برصيد سالب؟",
            code: STOCK_CONFIRM_REQUIRED,
            shortfalls: error.shortfalls,
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: "الكمية المتاحة في المخزون لا تكفي لهذه الحركة", code: STOCK_BLOCKED },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message.startsWith(`${STOCK_BLOCKED}::`)) {
      const detail = error.message.slice(`${STOCK_BLOCKED}::`.length);
      return NextResponse.json(
        { error: `الكمية المتاحة في المستودع لا تكفي — ${detail}`, code: STOCK_BLOCKED },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message.startsWith(STOCK_BLOCKED)) {
      return NextResponse.json({ error: "الكمية المتاحة في المخزون لا تكفي لهذه الحركة", code: STOCK_BLOCKED }, { status: 409 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return errorResponse(error);
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);




