import { nextDocumentNumber } from "@/lib/document-number";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { findOrCreateMainWarehouse, receivePurchaseIntoStock } from "@/lib/stock-movement-helper";
import { AccountingError } from "@/lib/accounting/journal";
import { normalizePurchaseItems } from "@/lib/purchase-items";
import { traceError } from "@/lib/prisma-errors";
import { getPurchasesFeed } from "@/lib/purchases-feed";
import { computePurchaseTotals, PurchasePricingError } from "@/lib/purchase-pricing";
import { syncPurchaseShipping } from "@/lib/purchase-shipping";
import { syncPurchasePayment } from "@/lib/purchase-payment";
import { syncPurchaseJournal } from "@/lib/purchase-journal";
import { TreasuryError } from "@/lib/treasury";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { previewInRollback } from "@/lib/preview";
import { formatNumberAr } from "@/lib/format-number";
import type { PrismaTx } from "@/lib/treasury";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * The figures the preview window shows, read from the same transaction that ran
 * the create: the box it pays from and the shelf each line lands on.
 */
type PurchaseImpactSnapshot = {
  treasuryId: string | null;
  treasuryName: string;
  treasuryBalance: number;
  stock: Map<string, { name: string; quantity: number }>;
};

async function snapshot(tx: PrismaTx, args: {
  companyId: string;
  paymentTreasuryId: string | null;
  items: { productId: string; warehouseId?: string | null }[];
}): Promise<PurchaseImpactSnapshot> {
  const treasury = args.paymentTreasuryId
    ? await tx.treasury.findUnique({ where: { id: args.paymentTreasuryId }, select: { id: true, name: true, currentBalance: true } })
    : await tx.treasury.findFirst({ where: { companyId: args.companyId, isDefault: true }, select: { id: true, name: true, currentBalance: true } });
  const stock = new Map<string, { name: string; quantity: number }>();
  if (args.items.length > 0 && treasury) {
    const products = await tx.product.findMany({
      where: { id: { in: [...new Set(args.items.map((item) => item.productId))] } },
      select: { id: true, name: true },
    });
    const rows = await tx.warehouseInventory.findMany({
      where: { productId: { in: products.map((product) => product.id) } },
      select: { productId: true, quantity: true },
    });
    const onHand = new Map<string, number>();
    for (const row of rows) onHand.set(row.productId, (onHand.get(row.productId) ?? 0) + Number(row.quantity ?? 0));
    for (const product of products) {
      stock.set(product.id, { name: product.name, quantity: onHand.get(product.id) ?? 0 });
    }
  }
  return {
    treasuryId: treasury?.id ?? null,
    treasuryName: treasury?.name ?? "",
    treasuryBalance: Number(treasury?.currentBalance ?? 0),
    stock,
  };
}

function buildImpact(result: {
  order: { orderNumber?: string | null; total?: number | null; paidAmount?: number | null; id?: string; supplier?: { name?: string } | null } | null;
  before: PurchaseImpactSnapshot;
  after: PurchaseImpactSnapshot;
}): ImpactPreview {
  const round = (value: number) => Math.round(Number(value ?? 0) * 100) / 100;
  const order = result.order ?? {};
  const total = round(Number(order.total ?? 0));
  const paid = round(Number(order.paidAmount ?? 0));
  const effects: ImpactPreview["effects"] = [];
  if (result.before.treasuryId) {
    effects.push({
      label: `خزنة ${result.before.treasuryName}`,
      before: round(result.before.treasuryBalance),
      after: round(result.after.treasuryBalance),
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
  if (result.after.treasuryBalance < 0) {
    warnings.push(`رصيد الخزينة بعد الدفع ${formatNumberAr(round(result.after.treasuryBalance))} ج.م — هيبقى سالب.`);
  }
  return {
    kind: "أمر شراء",
    reference: order.orderNumber ?? null,
    party: order.supplier?.name ? { label: "المورد", name: order.supplier.name } : null,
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

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("purchases");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const params = new URL(request?.url ?? "http://localhost/api/purchases").searchParams;
    const supplierFilter = (params.get("supplier") ?? "").trim();
    // The list is filtered and paged in the database. It used to arrive whole
    // and get filtered on screen, so the cards above the table counted only the
    // rows the browser had downloaded.
    const pageParam = params.get("page");
    const feed = await getPurchasesFeed(scopeCompanyId, supplierFilter || null, {
      q: params.get("q"),
      status: params.get("status"),
      companyId: params.get("company"),
      from: params.get("from"),
      to: params.get("to"),
      page: pageParam ? Math.max(1, Number(pageParam) || 1) : null,
      pageSize: Number(params.get("pageSize") ?? 25) || 25,
      sort: params.get("sort"),
      dir: params.get("dir"),
    });
    return NextResponse.json(feed);
  } catch (error) {
    return NextResponse.json(
      { error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" },
      { status: traceError("[purchases:GET] fetch failed", error) }
    );
  }
}

const PAYMENT_METHOD_VALUES = new Set(["CASH", "CREDIT"]);

function normalizePurchasePayment(input: {
  paymentMethod?: unknown;
  paidAmount?: unknown;
  total: number;
  status?: unknown;
}): { paymentMethod: "CASH" | "CREDIT"; paymentStatus: "PENDING" | "PARTIAL" | "PAID"; paidAmount: number } {
  const rawMethod = typeof input.paymentMethod === "string" ? input.paymentMethod.trim().toUpperCase() : "";
  const paymentMethod = (PAYMENT_METHOD_VALUES.has(rawMethod) ? rawMethod : "CASH") as "CASH" | "CREDIT";
  const orderStatus = typeof input.status === "string" ? input.status.trim().toUpperCase() : "DRAFT";
  // Draft or cancelled orders have no posted treasury disbursement yet, so they must stay PENDING/0.
  if (orderStatus === "DRAFT" || orderStatus === "CANCELLED") {
    return { paymentMethod, paymentStatus: "PENDING", paidAmount: 0 };
  }
  const total = Number.isFinite(input.total) && input.total >= 0 ? input.total : 0;
  const provided = input.paidAmount !== undefined && input.paidAmount !== null && input.paidAmount !== "";
  let paidAmountRaw = provided ? Number(input.paidAmount) : NaN;
  if (!Number.isFinite(paidAmountRaw)) paidAmountRaw = paymentMethod === "CASH" ? total : 0;
  paidAmountRaw = Math.max(0, Math.min(paidAmountRaw, total));

  // CASH defaults to fully paid unless an explicit paidAmount was provided.
  const paidAmount = paymentMethod === "CASH" && !provided ? total : paidAmountRaw;
  let paymentStatus: "PENDING" | "PARTIAL" | "PAID" = "PENDING";
  if (paidAmount >= total && total > 0) paymentStatus = "PAID";
  else if (paidAmount > 0) paymentStatus = "PARTIAL";
  else paymentStatus = "PENDING";

  return { paymentMethod, paymentStatus, paidAmount };
}

/**
 * Is this request the preview, or a save? Both the header and the preview path
 * are required, so a save posted to /api/purchases can never be answered with a
 * rolled-back create. See the same guard in the sales route.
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
  try {

    const actor = await requireAction("purchases", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const companyDeniedEarly = crossCompanyResponse(
      actor as CompanyScopedActor,
      typeof (body as { companyId?: unknown }).companyId === "string" ? String((body as { companyId?: unknown }).companyId) : null,
    );
    if (companyDeniedEarly) return companyDeniedEarly;
    const { items, paymentMethod: rawPaymentMethod, paidAmount: rawPaidAmount, clientRequestId: rawClientRequestId, ...data } = body;
    const clientRequestId = typeof rawClientRequestId === "string" ? rawClientRequestId.trim().slice(0, 120) : "";
    // An unknown method is refused by name. Coercing it to cash posted a payment
    // the person never asked for: an order sent as INSTALLMENT came back saved as
    // cash, with the treasury already debited.
    const wantedMethod = typeof rawPaymentMethod === "string" ? rawPaymentMethod.trim().toUpperCase() : "";
    if (wantedMethod && !PAYMENT_METHOD_VALUES.has(wantedMethod)) {
      return NextResponse.json(
        { error: "طريقة الدفع غير معروفة — المسموح: كاش أو أجل.", code: "INVALID_PAYMENT_METHOD", field: "paymentMethod" },
        { status: 400 },
      );
    }
    const itemsProvided = Array.isArray(items);
    const normalizedItems = itemsProvided ? normalizePurchaseItems(items) : null;
    const invoiceNumber = typeof data.invoiceNumber === "string" ? data.invoiceNumber.trim().slice(0, 120) : "";
    // A status the enum does not hold used to reach Prisma and come back as a
    // 500 with a database error. It is refused by name here instead.
    if (typeof data.status === "string" && data.status.trim() !== "") {
      const wantedStatus = data.status.trim().toUpperCase();
      if (!["DRAFT", "CONFIRMED", "RECEIVED", "CANCELLED"].includes(wantedStatus)) {
        return NextResponse.json(
          { error: "حالة أمر الشراء غير صالحة — المسموح: مسودة، مؤكد، مستلم، ملغي.", code: "INVALID_PURCHASE_STATUS" },
          { status: 400 },
        );
      }
      data.status = wantedStatus;
    }
    if (!itemsProvided || !normalizedItems || normalizedItems.length === 0) {
      return NextResponse.json(
        { error: "أمر الشراء لازم يحتوي على بند واحد على الأقل — أضف منتجاً وكمية وسعراً", code: "ITEMS_REQUIRED" },
        { status: 400 }
      );
    }

    // A date-only string ("2026-12-18") used to reach Prisma as-is and blow up
    // into "تعذرت الإضافة" with no field message. Validate it here instead.
    const parsedOrderDate = data.orderDate ? new Date(String(data.orderDate)) : null;
    if (!parsedOrderDate || Number.isNaN(parsedOrderDate.getTime())) {
      return NextResponse.json(
        { error: "تاريخ أمر الشراء غير صالح — اختر تاريخاً صحيحاً", code: "INVALID_ORDER_DATE" },
        { status: 400 }
      );
    }
    data.orderDate = parsedOrderDate;

    const subtotal = (normalizedItems ?? []).reduce(
      (sum, item) => sum + item.quantity * item.unitPrice,
      0
    );
    let pricing;
    try {
      pricing = computePurchaseTotals({
        subtotal,
        discountType: data.discountType,
        discountValue: data.discountValue,
        shippingCost: data.shippingCost,
      });
    } catch (e) {
      if (e instanceof PurchasePricingError) {
        return NextResponse.json({ error: e.message, code: e.code }, { status: 400 });
      }
      throw e;
    }
    // total = net of discount (supplier balance). Shipping is company-paid and kept apart.
    const total = pricing.netTotal;
    const shippingTreasuryId =
      typeof data.shippingTreasuryId === "string" && data.shippingTreasuryId ? data.shippingTreasuryId : null;
    const paymentTreasuryId =
      typeof data.paymentTreasuryId === "string" && data.paymentTreasuryId ? data.paymentTreasuryId : null;
    const warnings: string[] = [];

    const companyId = typeof data.companyId === "string" ? data.companyId : "";
    const supplierId = typeof data.supplierId === "string" ? data.supplierId : "";
    const [company, supplier] = await Promise.all([
      companyId ? prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }) : null,
      supplierId ? prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, companyId: true } }) : null,
    ]);
    if (companyId && !company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!companyId && data.status === "RECEIVED") {
      return NextResponse.json({ error: "الشركة مطلوبة عند استلام أمر الشراء", code: "COMPANY_REQUIRED_FOR_RECEIVE" }, { status: 400 });
    }
    if (supplierId && !supplier) {
      return NextResponse.json({ error: "المورد غير موجود", code: "SUPPLIER_NOT_FOUND" }, { status: 400 });
    }
    // A supplier belongs to one company. An order that names a supplier from
    // another company would book a payable inside a company whose supplier
    // statement never shows it, and no party could settle it from there.
    if (supplier && companyId && supplier.companyId && supplier.companyId !== companyId) {
      return NextResponse.json(
        {
          error: "المورد تابع لشركة تانية، فمينفعش يتحط على أمر شراء في الشركة المختارة. اختار مورد من نفس الشركة أو أضف المورد عليها.",
          code: "SUPPLIER_COMPANY_MISMATCH",
        },
        { status: 400 },
      );
    }
    if (normalizedItems && normalizedItems.length > 0) {
      const distinct = new Set(normalizedItems.map((item) => item.productId));
      const found = await prisma.product.count({ where: { id: { in: [...distinct] } } });
      if (found !== distinct.size) {
        return NextResponse.json({ error: "منتج غير موجود في سطر المنتجات", code: "PRODUCT_NOT_FOUND" }, { status: 400 });
      }
      const companyMismatch = await prisma.product.count({ where: { id: { in: [...distinct] }, companyId: { not: companyId } } });
      if (companyMismatch > 0) {
        return NextResponse.json({ error: "بعض المنتجات لا تنتمي للشركة المختارة", code: "PRODUCT_COMPANY_MISMATCH" }, { status: 400 });
      }

      // A line may name the warehouse it is received into. It has to be one of
      // this company's own active warehouses; a line that names none is received
      // into the company's main warehouse, as every line was before.
      const requestedWarehouses = [
        ...new Set(normalizedItems.map((item) => item.warehouseId ?? "").filter(Boolean)),
      ];
      if (requestedWarehouses.length > 0) {
        const owned = await prisma.warehouse.count({
          where: { id: { in: requestedWarehouses }, companyId, isActive: true },
        });
        if (owned !== requestedWarehouses.length) {
          return NextResponse.json(
            {
              error: "المستودع المختار لا يتبع هذه الشركة أو غير نشط — اختر مستودعاً من نفس الشركة.",
              code: "WAREHOUSE_NOT_IN_COMPANY",
            },
            { status: 400 },
          );
        }
      }
    }
    if (invoiceNumber) {
      const duplicate = await prisma.purchaseOrder.findFirst({
        where: { companyId, supplierId, invoiceNumber, status: { not: "CANCELLED" } },
        select: { id: true },
      });
      if (duplicate) {
        return NextResponse.json({ error: "رقم بيان/فاتورة المورد مسجل بالفعل لهذا المورد", code: "DUPLICATE_PURCHASE_INVOICE" }, { status: 409 });
      }
    }
    if (clientRequestId) {
      const existingByRequest = await prisma.purchaseOrder.findFirst({
        where: { companyId, supplierId, clientRequestId },
        include: { supplier: true, company: true, items: { include: { product: true } }, invoices: true },
      });
      if (existingByRequest) return NextResponse.json(existingByRequest, { status: 200 });
    }

    if ((data.status === "DRAFT" || data.status === "CANCELLED") && (rawPaymentMethod === "CASH" || Number(rawPaidAmount ?? 0) > 0)) {
      return NextResponse.json(
        {
          error: "أمر الشراء بحالة مسودة لا يمكن تسجيل دفعة نقدية عليه — اختر «تم الاستلام» أو غيّر طريقة الدفع إلى آجل",
          code: "DRAFT_CANNOT_BE_PAID",
        },
        { status: 400 },
      );
    }

    const payment = normalizePurchasePayment({
      paymentMethod: rawPaymentMethod,
      paidAmount: rawPaidAmount,
      total,
      status: data.status,
    });

    // What is left on account is a real payable: it posts to 2001 and to the
    // supplier's statement. An order with no supplier would post the payable with
    // no party to settle it, and the supplier balances would stop matching the
    // payables account by exactly that amount (PO-2026-000033 was one).
    if (!supplierId && data.status !== "DRAFT" && data.status !== "CANCELLED" && payment.paidAmount < total) {
      return NextResponse.json(
        {
          error:
            "أمر الشراء ده بيسيب مبلغ مستحق على المورد، فلازم تحدد المورد قبل الحفظ — من غيره المبلغ هيتسجل في حساب الدائنين من غير طرف، وميزان الموردين مش هيطابقه.",
          code: "SUPPLIER_REQUIRED_FOR_PAYABLE",
        },
        { status: 400 },
      );
    }

    let purchaseOrder = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        claimAudit("PurchaseOrder");
        const runCreate = async (tx: PrismaTx) => {
          // PO-YYYY-NNNNNN per company and year: each company keeps its own
          // books, so each company counts from its own highest number and a
          // number is unique inside the company rather than across the group.
          const poYear = new Date().getFullYear();
          const orderNumber = await nextDocumentNumber(tx, "PURCHASE", new Date(), data.companyId, async () => {
            const last = await tx.purchaseOrder.findFirst({
              where: { companyId: data.companyId, orderNumber: { startsWith: `PO-${poYear}-` } },
              orderBy: { orderNumber: "desc" },
              select: { orderNumber: true },
            });
            const parsed = Number(last?.orderNumber?.split("-").pop() ?? 0);
            return Number.isFinite(parsed) ? parsed : 0;
          });
      const created = await tx.purchaseOrder.create({
        data: {
          orderNumber,
          companyId: data.companyId,
          supplierId: data.supplierId,
          invoiceNumber: invoiceNumber || null,
          clientRequestId: clientRequestId || null,
          status: data.status,
          orderDate: data.orderDate,
          notes: data.notes ?? null,
          total,
          discountType: pricing.discountType,
          discountValue: pricing.discountValue,
          discountAmount: pricing.discountAmount,
          shippingCost: pricing.shippingCost,
          shippingTreasuryId,
          paymentTreasuryId,
          paymentMethod: payment.paymentMethod,
          paymentStatus: payment.paymentStatus,
          paidAmount: payment.paidAmount,
          ...(normalizedItems && {
            items: {
              create: normalizedItems.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                warehouseId: item.warehouseId ?? null,
              })),
            },
          }),
        },
        include: {
          supplier: true,
          company: true,
          items: {
            include: { product: true },
          },
          invoices: true,
        },
      });

      // دفعة مرتبطة بالفاتورة: سند صرف حقيقي من الخزينة + دفعة مورد (تظهر في كشف المورد).
      if (created.paidAmount > 0) {
        const paid = await syncPurchasePayment(
          tx,
          {
            id: created.id,
            supplierId: created.supplierId,
            companyId: created.companyId,
            orderDate: created.orderDate,
            invoiceNumber: created.invoiceNumber,
            orderNumber: created.orderNumber,
            total: created.total,
            paymentMethod: created.paymentMethod || "CASH",
            paidAmount: created.paidAmount,
            status: created.status,
            paymentTreasuryId,
          },
          actor.id,
          readOverdraftConfirmation(body),
        );
        warnings.push(...paid.warnings);
        if (paid.treasuryId && paid.treasuryId !== paymentTreasuryId) {
          await tx.purchaseOrder.update({ where: { id: created.id }, data: { paymentTreasuryId: paid.treasuryId } });
        }
      }

      // استلام فوري عند الإنشاء: أدخل البضاعة للمخزون مرتبطة بأمر الشراء الحقيقي.
      if (created.status === "RECEIVED") {
        // Received warehouse by warehouse: a line that names none lands in the
        // company's main warehouse, which is where receipts went before.
        const mainWarehouse = await findOrCreateMainWarehouse(tx, created.companyId);
        const lines = created.items as unknown as {
          productId: string;
          quantity: number;
          unitPrice: number;
          warehouseId: string | null;
        }[];
        const byWarehouse = new Map<string, { productId: string; quantity: number; unitPrice: number }[]>();
        for (const line of lines) {
          const warehouseId = line.warehouseId ?? mainWarehouse.id;
          const list = byWarehouse.get(warehouseId) ?? [];
          list.push({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice });
          byWarehouse.set(warehouseId, list);
        }
        for (const [warehouseId, items] of byWarehouse) {
          await receivePurchaseIntoStock(tx, {
            purchaseOrderId: created.id,
            orderLabel: created.orderNumber,
            warehouseId,
            items,
          });
        }
      }

      // مصاريف النقل: تدفعها الشركة من الخزينة، ولا تمس رصيد المورد.
      if (pricing.shippingCost > 0) {
        const shipping = await syncPurchaseShipping(
          tx,
          {
            id: created.id,
            companyId: created.companyId,
            status: created.status,
            orderDate: created.orderDate,
            invoiceNumber: created.invoiceNumber,
            orderNumber: created.orderNumber,
            shippingCost: pricing.shippingCost,
            shippingTreasuryId,
          },
          actor.id,
          readOverdraftConfirmation(body),
        );
        warnings.push(...shipping.warnings);
        if (shipping.treasuryId && shipping.treasuryId !== shippingTreasuryId) {
          await tx.purchaseOrder.update({ where: { id: created.id }, data: { shippingTreasuryId: shipping.treasuryId } });
        }
      }

      warnings.push(
        ...(await syncPurchaseJournal(tx, {
          id: created.id,
          orderNumber: created.orderNumber,
          companyId: created.companyId,
          orderDate: created.orderDate,
          invoiceNumber: created.invoiceNumber,
          status: created.status,
          total: created.total,
          discountAmount: pricing.discountAmount,
          shippingCost: pricing.shippingCost,
          paidAmount: created.paidAmount,
        })),
      );

      const full = await tx.purchaseOrder.findUnique({
        where: { id: created.id },
        include: { supplier: true, company: true, items: { include: { product: true } }, invoices: true },
      });

      // Logged inside the transaction that creates the invoice: one row, and a
      // rollback leaves none.
      await recordAudit(tx, { entity: "PurchaseOrder", entityId: created.id, action: "CREATE", after: full });

      return full;
    };

        if (preview) {
          const snapshotArgs = {
            companyId: data.companyId,
            paymentTreasuryId: payment.paidAmount > 0 ? paymentTreasuryId : null,
            items: (normalizedItems ?? []).map((item) => ({ productId: item.productId, warehouseId: item.warehouseId ?? null })),
          };
          const impact = await previewInRollback(async (tx) => {
            const before = await snapshot(tx, snapshotArgs);
            const order = await runCreate(tx);
            const after = await snapshot(tx, snapshotArgs);
            return { order, before, after };
          });
          return NextResponse.json(buildImpact(impact));
        }

        purchaseOrder = await auditTransaction(runCreate, { maxWait: 10000, timeout: 60000 });
        break;
      } catch (err) {
        const pErr = err as { code?: string; meta?: { target?: string | string[] } } | null;
        const target = String(pErr?.meta?.target || "");
        if (pErr?.code === "P2002" && target.includes("orderNumber") && attempt < 2) {
          warnings.length = 0;
          continue;
        }
        throw err;
      }
    }

    const uniqueWarnings = [...new Set(warnings)];
    return NextResponse.json(uniqueWarnings.length ? { ...purchaseOrder, warnings: uniqueWarnings } : purchaseOrder, { status: 201 });
  } catch (error) {
    // A missing chart of accounts, or a missing account for one of the roles,
    // must read as a sentence the accountant can act on, not as a 500.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const prismaError = error as { code?: string; meta?: { target?: string | string[] } } | null;
    if (prismaError?.code === "P2002") {
      const target = String(prismaError.meta?.target || "");
      if (target.includes("clientRequestId")) {
        const body = await request.clone().json().catch(() => null);
        const companyId = typeof body?.companyId === "string" ? body.companyId : "";
        const supplierId = typeof body?.supplierId === "string" ? body.supplierId : "";
        const clientRequestId = typeof body?.clientRequestId === "string" ? body.clientRequestId.trim().slice(0, 120) : "";
        if (companyId && supplierId && clientRequestId) {
          const existing = await prisma.purchaseOrder.findFirst({
            where: { companyId, supplierId, clientRequestId },
            include: { supplier: true, company: true, items: { include: { product: true } }, invoices: true },
          });
          if (existing) return NextResponse.json(existing, { status: 200 });
        }
      }
      if (target.includes("invoiceNumber")) {
        return NextResponse.json({ error: "رقم بيان/فاتورة المورد مسجل بالفعل لهذا المورد", code: "DUPLICATE_PURCHASE_INVOICE" }, { status: 409 });
      }
      if (target.includes("orderNumber")) {
        return NextResponse.json({ error: "تعذر توليد رقم أمر شراء فريد، يرجى المحاولة مرة أخرى", code: "DUPLICATE_ORDER_NUMBER" }, { status: 409 });
      }
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[purchases:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
