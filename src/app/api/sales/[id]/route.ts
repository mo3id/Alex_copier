import { apiError, errorResponse, withApiErrors, authFailure } from "@/lib/api-errors";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { TreasuryError, postTreasuryTransaction, requireCompanyTreasury } from "@/lib/treasury";
import { resolveTaxRate } from "@/lib/vat";
import { getGlobalVatRate } from "@/lib/vat-settings";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import { collectionSplitOnDelete, computeCreditSplit, creditUsedNote, salesPaymentNote, salesPaymentWhere } from "@/lib/customer-credit";
import { sanitizePaymentMethod } from "@/lib/payment-method";
import { postSaleReceiptToTreasury, reverseSaleTreasuryReceipts } from "@/lib/sales-treasury";
import { displayOrderReference, salesOrderReference } from "@/lib/order-reference";
import {
  SALES_JE_EDIT_REVERSAL,
  SALES_JE_FAMILY,
  SALES_JE_REF,
  SALES_JE_REVERSAL,
  buildSaleJournalLines,
} from "@/lib/sales-journal";
import { postJournalEntry } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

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
  removeTradeInItems,
  tradeInCreditTotal,
} from "@/lib/trade-in-items";

async function isInterCompanyOrder(tx: typeof prisma, id: string) {
  if (!tx.interCompanyInvoice || typeof tx.interCompanyInvoice.findFirst !== "function") return false;
  const invoice = await tx.interCompanyInvoice.findFirst({
    where: { salesOrderId: id },
    select: { id: true },
  });
  return Boolean(invoice);
}

function interCompanyGuardResponse() {
  return NextResponse.json(
    {
      error: "هذه فاتورة بيع داخلي؛ عدّلها من تبويب البيع الداخلي أو المشتريات.",
      code: "INTERCOMPANY_USE_DEDICATED_ROUTE",
    },
    { status: 409 }
  );
}

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("sales");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const sale = await prisma.salesOrder.findUnique({
      where: { id },
      include: {
        customer: true,
        company: true,
        salesCategory: true,
        items: {
          include: { product: true, tradeInProduct: true },
        },
        tradeInItems: { include: { product: true } },
        installments: true,
      },
    });

    if (!sale) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // A direct link to another company's invoice is still a read of that
    // company's money. The list is filtered by company; the record path has to
    // answer the same question, or the id in the URL is the whole guard.
    if (!canActOnCompany(user as CompanyScopedActor, sale.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json(sale);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    if (await isInterCompanyOrder(prisma, id)) return interCompanyGuardResponse();
    const body = await request.json();
    const { items, installments, tradeIns: rawTradeIns, ...raw } = body;

    if (!raw.companyId || !raw.customerId || !raw.orderType || !raw.paymentMethod || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "بيانات البيع غير مكتملة", code: "SALE_FIELDS_REQUIRED" }, { status: 400 });
    }
    if (items.some((item: { productId?: string; quantity?: number; unitPrice?: number }) => !item.productId || !Number.isInteger(item.quantity) || (item.quantity ?? 0) <= 0 || !Number.isFinite(item.unitPrice) || (item.unitPrice ?? -1) < 0)) {
      return NextResponse.json({ error: "بنود البيع غير صالحة", code: "INVALID_SALE_ITEMS" }, { status: 400 });
    }
    // The same rule the invoice is created under: a line at zero price is a
    // decision, and an edit used to save it without a word while creating the
    // same invoice asked first. The screen already knows this code and re-sends
    // the edit with the confirmation.
    const zeroPriceLines = (items as { unitPrice?: number }[]).filter((item) => Number(item.unitPrice) === 0);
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

    const existing = await prisma.salesOrder.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        companyId: true,
        paymentMethod: true,
        total: true,
        paidAmount: true,
        creditUsed: true,
        tradeInTotal: true,
        orderDate: true,
        items: { include: { tradeInProduct: true } },
        tradeInItems: { select: { productId: true } },
        installments: { select: { id: true } },
        returns: { select: { status: true } },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "فاتورة البيع غير موجودة", code: "SALE_NOT_FOUND" }, { status: 404 });
    }
    const hasActiveReturns = existing.returns.some(
      (r) => r.status === "APPROVED" || r.status === "COMPLETED"
    );
    if (hasActiveReturns) {
      return NextResponse.json({ error: "لا يمكن تعديل فاتورة لها مرتجعات مقبولة. احذف المرتجعات أولاً", code: "HAS_ACTIVE_RETURNS" }, { status: 400 });
    }

    const defaultVatRate = raw.isTaxInvoice ? await getGlobalVatRate() : undefined;
    const resolvedTaxRate = resolveTaxRate(raw.isTaxInvoice, raw.taxRate, defaultVatRate);
    const companyId = String(raw.companyId).trim();
    // Editing an invoice must not move it into another company: the sale itself is
    // already checked above, and the company named by the edit is checked too.
    const companyDenied = crossCompanyResponse(actor as CompanyScopedActor, companyId);
    if (companyDenied) return companyDenied;
    const customerId = String(raw.customerId).trim();
    const orderType = String(raw.orderType).trim() as "MACHINE_SALE" | "SPARE_PART_SALE";
    const paymentMethod = sanitizePaymentMethod(raw.paymentMethod);
    if (!paymentMethod) {
      return NextResponse.json({ error: "طريقة الدفع غير صالحة (كاش أو أجل فقط)", code: "INVALID_PAYMENT_METHOD" }, { status: 400 });
    }
    const orderDate = new Date(raw.orderDate ?? existing.orderDate);
    if (!Number.isFinite(orderDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الطلب غير صالح", code: "INVALID_ORDER_DATE" }, { status: 400 });
    }
    const notes = raw.notes ? String(raw.notes) : null;
    const engineerId = typeof raw.engineerId === "string" && raw.engineerId.trim() ? raw.engineerId : null;
    const discountVal = Math.max(0, Number(raw.discount) || 0);
    const discountType = (raw.discountType === "PERCENTAGE" ? "PERCENTAGE" : "FIXED") as "FIXED" | "PERCENTAGE";
    const isTaxInvoice = Boolean(raw.isTaxInvoice);

    const [company, customer] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }),
      prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }),
    ]);
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }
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

    const subtotal = items.reduce(
      (sum: number, item: { quantity: number; unitPrice: number; discount?: number }) =>
        sum + item.quantity * item.unitPrice - Math.min(item.discount ?? 0, item.quantity * item.unitPrice),
      0
    );
    // Same rule as creating the invoice: an edit cannot swallow a discount that
    // is larger than the lines it discounts.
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

    // An invoice that has been paid down cannot be edited to a total below what
    // was already collected: the treasury keeps the cash, the invoice would say
    // it is owed less than it took, and nothing refunds the difference. The
    // screen refuses instead, and says what to do first.
    const alreadyPaid = Number(existing.paidAmount) || 0;
    if (alreadyPaid > 0.01 && total + 0.01 < alreadyPaid) {
      return NextResponse.json(
        {
          error: `الفاتورة مدفوع عليها ${alreadyPaid.toFixed(2)} ج.م، فمينفعش إجماليها يبقى ${total.toFixed(2)} ج.م. اعكس أو عدّل الدفعة الأول، أو خلّي الإجمالي أكبر من أو يساوي المدفوع.`,
          code: "TOTAL_BELOW_PAID",
          paidAmount: Math.round(alreadyPaid * 100) / 100,
          requestedTotal: total,
        },
        { status: 409 },
      );
    }

    // Returned items on an edited invoice: order-level lines first, legacy
    // per-line `tradeIn` only as a fallback for old invoices.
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
    // Trade-in value (قيمة الاستبدال) is customer coverage toward the invoice.
    const tradeInVal = tradeInCreditTotal(tradeIns);

    // Original debt contribution of this order (to be reversed) — matches the
    // POST forward logic. Unpaid portion adds debt; creditUsed consumed some of
    // the customer's under-account money (also reflected in remainingDebt).
    // A trade-in value covered part of the original invoice, so it is subtracted
    // from the unpaid portion to avoid over-reversing.
    const originalCreditUsed = Number((existing as { creditUsed?: number }).creditUsed) || 0;
    const originalTradeIn = Number((existing as { tradeInTotal?: number }).tradeInTotal) || 0;
    const originalUnpaid =
      existing.paymentMethod !== "CASH"
        ? Math.max(0, existing.total - existing.paidAmount - originalTradeIn)
        : 0;
    const originalRemainingDelta = originalUnpaid + originalCreditUsed;

    const warehouse = await prisma.warehouse.findFirst({
      where: { companyId, isMain: true },
      select: { id: true },
    });
    if (!warehouse) {
      return NextResponse.json(
        { error: "لا يوجد مستودع رئيسي لهذه الشركة — لا يمكن تعديل الفاتورة دون خصم من المخزون", code: "NO_MAIN_WAREHOUSE" },
        { status: 400 }
      );
    }

    // Every line goes back out of the store it came from. The edit screen sends
    // the line's warehouse; a line that names none keeps the warehouse on the
    // line it replaces, and only a line with neither falls back to the main
    // store. Writing every line to the main store left the real store short
    // forever and made a later return come back to the wrong one.
    const existingLineWarehouse = new Map<string, string | null>();
    for (const line of existing.items) {
      existingLineWarehouse.set(line.productId, (line as { warehouseId?: string | null }).warehouseId ?? null);
    }
    const requestedWarehouseIds = [
      ...new Set(
        (items as { warehouseId?: string | null }[])
          .map((item) => (typeof item.warehouseId === "string" && item.warehouseId ? item.warehouseId : ""))
          .filter(Boolean),
      ),
    ];
    const knownWarehouseIds = new Set(
      requestedWarehouseIds.length > 0
        ? (
            await prisma.warehouse.findMany({
              where: { id: { in: requestedWarehouseIds }, companyId },
              select: { id: true },
            })
          ).map((row) => row.id)
        : [],
    );
    const lineWarehouseIds = (items as { productId: string; warehouseId?: string | null }[]).map((item) => {
      const requested = typeof item.warehouseId === "string" && item.warehouseId ? item.warehouseId : null;
      if (requested && knownWarehouseIds.has(requested)) return requested;
      return existingLineWarehouse.get(item.productId) ?? warehouse.id;
    });

    // Hoisted out of the transaction so the response can tell the client which
    // items this edit left below zero.
    let acceptedShortfalls: StockShortfall[] = [];

    claimAudit("SalesOrder");

    const updated = await auditTransaction(async (tx) => {
      // 1) Reverse stock from the ORIGINAL order using recorded movements
      const stockMovements = await tx.stockMovement.findMany({ where: { referenceId: id } });
      for (const movement of stockMovements) {
        if (movement.movementType === "SALE_OUT") {
          await tx.warehouseInventory.upsert({
            where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
            update: { quantity: { increment: movement.quantity } },
            create: { warehouseId: movement.warehouseId, productId: movement.productId, quantity: movement.quantity },
          });
        } else if (movement.movementType === "PURCHASE_IN" || movement.movementType === "SALE_RETURN_IN") {
          const inv = await tx.warehouseInventory.findUnique({
            where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
          });
          const available = inv?.quantity ?? 0;
          const deduct = Math.max(0, Math.min(available, movement.quantity));
          if (inv && deduct > 0) {
            await tx.warehouseInventory.update({
              where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
              data: { quantity: available - deduct },
            });
          }
        }
      }
      await tx.stockMovement.deleteMany({ where: { referenceId: id } });

      // 2) Remove original line items + every returned-item product
      const legacyTradeInProductIds = existing.items
        .map((it) => it.tradeInProductId)
        .filter((pid): pid is string => Boolean(pid));
      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: id } });
      await removeTradeInItems(tx, id, legacyTradeInProductIds);
      // 3) Remove installments (will be recreated if provided)
      if (existing.installments.length > 0) {
        await tx.installment.deleteMany({ where: { salesOrderId: id } });
      }

      // 4) Reverse original customer debt (including consumed under-account
      // credit) and drop the statement rows we recorded for the credit usage.
      if (originalRemainingDelta > 0) {
        const debtBefore = await tx.customer.findUnique({
          where: { id: existing.customerId },
          select: { totalDebt: true, remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: existing.customerId },
          data: {
            totalDebt: Math.max(0, (debtBefore?.totalDebt ?? 0) - originalUnpaid),
            remainingDebt: (debtBefore?.remainingDebt ?? 0) - originalRemainingDelta,
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
          update: { balance: { decrement: originalRemainingDelta } },
          create: { customerId: existing.customerId, companyId: existing.companyId, balance: -originalRemainingDelta },
        });
      }
      await tx.customerPayment.deleteMany({
        where: { customerId: existing.customerId, ...salesPaymentWhere(id) },
      });

      // 5) Deduct new stock
      // This runs AFTER the original order's stock was returned in step 1, so the
      // shortfall the user is warned about is measured against the balance the
      // item will actually end on — not against one that still has this order's
      // units missing.
      const policy = await getInventoryPolicy(companyId, tx);
      const linesByWarehouse = new Map<string, { productId: string; quantity: number }[]>();
      for (const [index, item] of (items as { productId: string; quantity: number }[]).entries()) {
        const warehouseId = lineWarehouseIds[index] ?? warehouse.id;
        const list = linesByWarehouse.get(warehouseId) ?? [];
        list.push({ productId: item.productId, quantity: item.quantity });
        linesByWarehouse.set(warehouseId, list);
      }
      const shortfalls: StockShortfall[] = [];
      for (const [warehouseId, lines] of linesByWarehouse) {
        shortfalls.push(
          ...(await deductStockForSale(tx, {
            warehouseId,
            lines,
            policy,
            confirmed: raw.allowNegativeStock === true,
          })),
        );
      }
      acceptedShortfalls = shortfalls;
      const shortfallNote =
        shortfalls.length > 0
          ? ` — عجز مخزون: ${shortfalls.map((s) => `${s.productName} (${s.resultingBalance})`).join("، ")}`
          : "";

      // 6) Compute how the new invoice total is covered (under-account credit is
      // consumed FIRST, then the user-provided upfront cash), and read the new
      // customer's balance fresh since step 4 may have reversed the old customer.
      const customerNow = await tx.customer.findUnique({
        where: { id: customerId },
        select: { remainingDebt: true },
      });
      const creditSplit = computeCreditSplit(total, customerNow?.remainingDebt ?? 0, Number(raw.paidAmount) || 0, paymentMethod, tradeInVal);
      const initialPaidAmount = creditSplit.paidAmount;

      await tx.salesOrder.update({
        where: { id },
        data: {
          companyId,
          customerId,
          engineerId,
          categoryId: typeof raw.categoryId === "string" && raw.categoryId ? raw.categoryId : null,
          orderDate,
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
          tradeInTotal: 0,
        },
      });

      // 7) Apply new customer balance:
      //    - unpaid  => new debt (totalDebt + remainingDebt)
      //    - creditUsed => under-account money consumed by this invoice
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

      // Record how the invoice was covered so the statement shows it clearly.
      const paymentEffectiveDate = orderDate;
      if (creditSplit.creditUsed > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId,
            amount: creditSplit.creditUsed,
            paymentDate: paymentEffectiveDate,
            notes: salesPaymentNote(id, creditUsedNote(id)),
          },
        });
      }
      if (paymentMethod !== "CASH" && creditSplit.cashUpfront > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId,
            amount: creditSplit.cashUpfront,
            paymentDate: paymentEffectiveDate,
            notes: salesPaymentNote(id, "دفع مبدئي"),
          },
        });
      }

      // 8) Create new items + all returned items
      const tradeInTotal = await createTradeInItems({
        tx,
        orderId: id,
        companyId,
        warehouseId: warehouse.id,
        orderType,
        items: tradeIns,
      });

      // Read the purchase prices once: the same numbers post the cost of goods
      // sold and are stored on the line, so a later return reverses exactly what
      // this invoice posted.
      const editCostRows = await tx.product.findMany({
        where: { id: { in: (items as { productId: string }[]).map((it) => it.productId) } },
        select: { id: true, purchasePrice: true },
      });
      const editCostById = new Map(editCostRows.map((row) => [row.id, Number(row.purchasePrice) || 0]));

      for (const [index, item] of (items as {
        productId: string;
        quantity: number;
        unitPrice: number;
        discount?: number;
      }[]).entries()) {
        const lineWarehouseId = lineWarehouseIds[index] ?? warehouse.id;
        await tx.salesOrderItem.create({
          data: {
            salesOrderId: id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: Math.min(item.discount ?? 0, item.quantity * item.unitPrice),
            warehouseId: lineWarehouseId,
            unitCost: editCostById.get(item.productId) ?? 0,
          },
        });
        if (warehouse) {
          await tx.stockMovement.create({
            data: {
              warehouseId: lineWarehouseId,
              productId: item.productId,
              quantity: item.quantity,
              movementType: "SALE_OUT",
              referenceId: id,
              notes: `بيع — ${orderType} — ${id}${shortfallNote}`,
            },
          });
        }
      }

      if (tradeInTotal > 0) {
        await tx.salesOrder.update({ where: { id }, data: { tradeInTotal } });
      }

      await recalculatePaymentStatus(tx, id);

      // The books have to describe the invoice as it is now. Without this an
      // edit left the original entry in place: revenue, cash and cost kept the
      // old numbers while the invoice and the treasury showed the new ones.
      // Nothing is deleted: the old entry is reversed with its reason written
      // on it, then the corrected entry is posted, so the journal keeps the
      // whole story of the invoice.
      {
        // The net of the whole family — the standing entry plus every reversal
        // already posted for it — is what the books still say about this
        // invoice, so that is what gets reversed here. Reversing each standing
        // entry in turn reversed an entry that an earlier edit had already
        // reversed: a 150 invoice edited twice and then deleted left 600 of
        // revenue and a negative cash balance behind it. The purchase invoice
        // has always worked this way — see `purchase-journal.ts`.
        await closeOutJournalEntries(tx as never, {
          referenceTypes: SALES_JE_FAMILY,
          referenceId: id,
          companyId,
          reason: `عكس قيد تعديل فاتورة بيع ${existing.invoiceNumber || displayOrderReference(id, "SO")} من ${(Number(existing.total) || 0).toFixed(2)} إلى ${total.toFixed(2)}`,
          reversalReferenceType: SALES_JE_EDIT_REVERSAL,
        });
      }
      {
        const costById = editCostById;
        const lines = await buildSaleJournalLines(tx as never, {
          companyId,
          total,
          taxable,
          tradeInValue: tradeInVal,
          paymentMethod,
          cashUpfront: creditSplit.cashUpfront,
          items: items as { productId: string; quantity: number }[],
          costById,
        });
        await postJournalEntry(tx as never, {
          companyId,
          date: new Date(raw.orderDate),
          description: `فاتورة بيع ${existing.invoiceNumber || displayOrderReference(id, "SO")}`,
          referenceType: SALES_JE_REF,
          referenceId: id,
          lines,
        });
      }

      await reverseSaleTreasuryReceipts(tx as never, {
        companyId: existing.companyId,
        customerId: existing.customerId,
        orderId: id,
        invoiceNumber: existing.invoiceNumber,
        actorId: actor.id,
        reason: `تعديل فاتورة مبيعات ${existing.invoiceNumber || displayOrderReference(id, "SO")}`,
      });
      if (creditSplit.cashUpfront > 0) {
        await postSaleReceiptToTreasury(tx as never, {
          companyId,
          customerId,
          orderId: id,
          invoiceNumber: existing.invoiceNumber,
          amount: creditSplit.cashUpfront,
          transactionDate: new Date(raw.orderDate),
          actorId: actor.id,
          treasuryId: typeof raw.treasuryId === "string" ? raw.treasuryId : null,
        });
      }

      const after = await tx.salesOrder.findUnique({
        where: { id },
        include: {
          customer: true,
          company: true,
          engineer: true,
          items: { include: { product: true, tradeInProduct: true } },
          tradeInItems: { include: { product: true } },
          installments: true,
        },
      });

      // Logged inside the same transaction as the edit, with both sides.
      await recordAudit(tx, { entity: "SalesOrder", entityId: id, action: "UPDATE", before: existing, after });

      return after;
    }, { timeout: 50000 });

    // The order plus the deficits this edit was allowed to leave, so the UI can
    // state the resulting balance instead of implying the stock was there.
    return NextResponse.json({ ...updated, negativeStockShortfalls: acceptedShortfalls });
  } catch (error) {
    if (error instanceof StockShortfallError) {
      if (error.code === STOCK_CONFIRM_REQUIRED) {
        return NextResponse.json(
          {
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
    if (error instanceof Error && error.message.startsWith(STOCK_BLOCKED)) {
      return NextResponse.json({ error: "الكمية المتاحة في المخزون لا تكفي لهذه الحركة", code: STOCK_BLOCKED }, { status: 409 });
    }
    return errorResponse(error);
  }
}

/**
 * A delete that was stopped is still something that happened: the log keeps the
 * attempt, the reason and the amount, so «ضغطت حذف ومفيش أي رسالة» can never be
 * the only trace of it.
 */
async function logRefusedDelete(
  order: { id: string; invoiceNumber?: string | null; customerId: string; companyId?: string | null },
  reason: string,
): Promise<void> {
  try {
    claimAudit("SalesOrder");
    await auditTransaction(async (tx) => {
      await recordAudit(tx, {
        entity: "SalesOrder",
        entityId: order.id,
        action: "DELETE_REFUSED",
        companyId: order.companyId ?? null,
        before: { invoiceNumber: order.invoiceNumber, customerId: order.customerId },
        after: { refusalReason: reason },
      });
    });
  } catch (error) {
    // The refusal itself must reach the user even if the log write fails.
    console.error("[sales] could not log the refused delete:", error);
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "delete");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    // The dialog asks why; the reason is kept with the record it deletes.
    const deleteReason =
      typeof (body as { reason?: unknown } | null)?.reason === "string"
        ? String((body as { reason?: string }).reason).trim().slice(0, 500)
        : "";
    if (await isInterCompanyOrder(prisma, id)) return interCompanyGuardResponse();

    const existing = await prisma.salesOrder.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        companyId: true,
        paymentMethod: true,
        total: true,
        paidAmount: true,
        creditUsed: true,
        tradeInTotal: true,
        items: { select: { id: true, tradeInProductId: true } },
        tradeInItems: { select: { productId: true } },
        installments: { select: { id: true } },
        returns: { select: { id: true, status: true } },
      },
    });

    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // Any return that is still alive blocks the delete, pending included.
    // Only approved returns used to count, so deleting an invoice silently took
    // its pending return with it and the return then answered 404: the
    // accountant had no idea a return went. Rejected and reversed returns are
    // already dead, so they do not block.
    const liveReturns = existing.returns.filter(
      (r) => r.status !== "REJECTED" && r.status !== "REVERSED",
    );
    if (liveReturns.length > 0) {
      const pending = liveReturns.filter((r) => r.status === "PENDING").length;
      const approved = liveReturns.length - pending;
      const parts: string[] = [];
      if (pending > 0) parts.push(`${pending} مرتجع معلّق`);
      if (approved > 0) parts.push(`${approved} مرتجع مقبول`);
      const refusal = `لا يمكن حذف الفاتورة لأن عليها ${parts.join(" و")}. احذف المرتجعات أو ارفضها أولاً ثم احذف الفاتورة.`;
      await logRefusedDelete(existing, refusal);
      return NextResponse.json(
        {
          error: refusal,
          code: "HAS_ACTIVE_RETURNS",
          returns: { total: liveReturns.length, pending, approved },
        },
        { status: 409 }
      );
    }

    // Money collected through a customer-level receipt is applied to invoices
    // FIFO and is not linked to one invoice. Deleting the invoice while that
    // receipt stands leaves the cash in the treasury and a phantom balance on
    // the customer, so make the user reverse the receipt first (its reversal
    // now takes the amount back off the invoice).
    // Money taken from the customer's screen is spread over his invoices FIFO
    // and carries no order id, so it is only found by subtracting what is
    // actually linked to this invoice. That share is refunded on delete; see
    // collectionSplitOnDelete for the arithmetic.
    const linkedCollected =
      existing.paymentMethod === "CASH"
        ? { _sum: { amount: 0 } }
        : await prisma.customerPayment.aggregate({
            where: { customerId: existing.customerId, ...salesPaymentWhere(existing.id) },
            _sum: { amount: true },
          });
    const deleteSplit = collectionSplitOnDelete({
      paymentMethod: existing.paymentMethod,
      total: existing.total,
      paidAmount: existing.paidAmount,
      tradeInTotal: Number(existing.tradeInTotal) || 0,
      linkedCollected: linkedCollected._sum.amount ?? 0,
    });
    const collectedElsewhere = deleteSplit.collectedElsewhere;
    {
      if (collectedElsewhere > 0.01) {
        // One action, one confirmation: with the confirmation the delete
        // reverses those receipts itself; without it, say exactly what will
        // happen so the screen can ask before doing it.
        const confirmed = (body as { confirmReverseCollections?: boolean } | null)?.confirmReverseCollections === true;
        if (!confirmed) {
          const refusal = `على الفاتورة دفعات تحصيل بقيمة ${collectedElsewhere.toFixed(2)}. الحذف بيعكس سندات القبض دي ويرجّع المبلغ من الخزينة في نفس الخطوة. وافق على الحذف من نافذة التأكيد، أو اعكس سند القبض الأول لو مش عايز تحذف الفاتورة.`;
          await logRefusedDelete(existing, refusal);
          return NextResponse.json(
            {
              error: refusal,
              code: "HAS_COLLECTED_PAYMENTS",
              needsConfirmation: true,
              collectedElsewhere: Math.round(collectedElsewhere * 100) / 100,
            },
            { status: 409 },
          );
        }
      }
    }

    claimAudit("SalesOrder");

    await auditTransaction(async (tx) => {
      // Reverse the customer debt this invoice created (unpaid + consumed
      // under-account credit). The trade-in value covered part of the invoice
      // at creation, so it must not be reversed here.
      const originalCreditUsed = Number(existing.creditUsed) || 0;
      const originalTradeIn = Number(existing.tradeInTotal) || 0;
      const originalUnpaid =
        existing.paymentMethod !== "CASH" ? deleteSplit.unpaidToReverse : 0;
      const originalRemainingDelta = originalUnpaid + originalCreditUsed;
      if (originalRemainingDelta > 0) {
        const debtBefore = await tx.customer.findUnique({
          where: { id: existing.customerId },
          select: { totalDebt: true, remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: existing.customerId },
          data: {
            totalDebt: Math.max(0, (debtBefore?.totalDebt ?? 0) - originalUnpaid),
            remainingDebt: (debtBefore?.remainingDebt ?? 0) - originalRemainingDelta,
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
          update: { balance: { decrement: originalRemainingDelta } },
          create: { customerId: existing.customerId, companyId: existing.companyId, balance: -originalRemainingDelta },
        });
      }
      // The share that a customer-level receipt had covered has no voucher of
      // its own to reverse, so it leaves the box as a payment to the customer
      // and comes back onto his account here. The invoice reversal above has
      // already removed it from the debt, so the two cancel and the customer,
      // the box and the trial balance all land on zero while the rest of that
      // receipt keeps covering the customer's other invoices.
      if (collectedElsewhere > 0.01) {
        const treasury = await requireCompanyTreasury(tx as never, existing.companyId);
        // When one live receipt of exactly this amount covered the invoice, that
        // receipt is the document this refund reverses — so the refund says so.
        // Without the link the original stayed «live»: RCV-2026-0024 kept reading
        // as a live receipt and the cash position counted 100 in and 100 out
        // while the box was back at zero. A refund that only takes part of a
        // receipt keeps no link: the rest of that receipt is still live money.
        const refundedReceipt =
          typeof tx.treasuryTransaction?.findFirst === "function"
            ? await tx.treasuryTransaction.findFirst({
                where: {
                  customerId: existing.customerId,
                  voucherType: "RECEIPT",
                  partyType: "CUSTOMER",
                  status: "POSTED",
                  isDeleted: false,
                  reversedTransactionId: null,
                  customerPaymentId: { not: null },
                  amount: { gte: collectedElsewhere - 0.01, lte: collectedElsewhere + 0.01 },
                  ...(existing.companyId ? { companyId: existing.companyId } : {}),
                },
                orderBy: { transactionDate: "desc" },
                select: { id: true },
              })
            : null;
        await postTreasuryTransaction(tx as never, {
          companyId: existing.companyId,
          treasuryId: treasury.id,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: collectedElsewhere,
          transactionDate: new Date(),
          description: `عكس تحصيل فاتورة ${existing.invoiceNumber ?? existing.id} — حذف الفاتورة`,
          partyType: "CUSTOMER",
          customerId: existing.customerId,
          createdBy: actor.id,
          // Reversing money that came in on the same invoice must never be
          // blocked by the box's balance: the cash being returned is the cash
          // this receipt brought.
          allowNegativeOverride: true,
          ...(refundedReceipt ? { reversedTransactionId: refundedReceipt.id } : {}),
        });
      }
      // The collections taken against this invoice go with it, and so do their
      // own ledger entries: leaving them would keep cash in the books that the
      // delete has just taken out of the treasury.
      const linkedPayments = await tx.customerPayment.findMany({
        where: { customerId: existing.customerId, ...salesPaymentWhere(existing.id) },
        select: { id: true },
      });
      if (linkedPayments.length > 0) {
        // Each collection's entry is closed out, not deleted: the cash comes out
        // of the treasury and the ledger keeps the collection and its reversal.
        for (const payment of linkedPayments) {
          await closeOutJournalEntries(tx, {
            referenceTypes: ["CUSTOMER_PAYMENT"],
            referenceId: payment.id,
            companyId: existing.companyId ?? "",
            reason: `حذف أمر البيع ${existing.invoiceNumber ?? existing.id}`,
            reversalReferenceType: "CUSTOMER_PAYMENT_REVERSAL",
          });
        }
      }
      await tx.customerPayment.deleteMany({
        where: { customerId: existing.customerId, ...salesPaymentWhere(existing.id) },
      });

      await reverseSaleTreasuryReceipts(tx as never, {
        companyId: existing.companyId,
        customerId: existing.customerId,
        orderId: existing.id,
        invoiceNumber: existing.invoiceNumber,
        actorId: actor.id,
        reason: `حذف فاتورة مبيعات ${salesOrderReference(existing)}`,
      });

      // Reverse stock movements for this order FIRST. Trade-in products must
      // not be deleted before this: deleting a Product cascades its movements
      // away, which would silently skip the trade-in reversal.
      const stockMovements = await tx.stockMovement.findMany({
        where: { referenceId: id },
      });

      for (const movement of stockMovements) {
        if (movement.movementType === "SALE_OUT") {
          // Reverse sale: increment warehouse inventory
          await tx.warehouseInventory.upsert({
            where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
            update: { quantity: { increment: movement.quantity } },
            create: { warehouseId: movement.warehouseId, productId: movement.productId, quantity: movement.quantity },
          });
        } else if (movement.movementType === "PURCHASE_IN" || movement.movementType === "SALE_RETURN_IN") {
          // Reverse trade-in: decrement available stock down to zero without blocking
          // invoice deletion if some trade-in units were already consumed.
          const inv = await tx.warehouseInventory.findUnique({
            where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
          });
          const available = inv?.quantity ?? 0;
          const deduct = Math.max(0, Math.min(available, movement.quantity));
          if (inv && deduct > 0) {
            await tx.warehouseInventory.update({
              where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
              data: { quantity: available - deduct },
            });
          }
        }
      }

      // Delete stock movements
      await tx.stockMovement.deleteMany({ where: { referenceId: id } });

      // Now safe to delete the returned-item products and their order-level rows.
      await removeTradeInItems(
        tx,
        id,
        existing.items.map((it) => it.tradeInProductId).filter((pid): pid is string => Boolean(pid))
      );

      // Delete non-active returns so they do not become orphaned with salesOrderId = null
      await tx.returnTransaction.deleteMany({
        where: { salesOrderId: id, status: { notIn: ["APPROVED", "COMPLETED"] } },
      });

      // The invoice's own ledger entry goes with it. Deleting the sale used to
      // reverse the treasury and the stock but leave the revenue entry posted,
      // so every deleted invoice kept inflating sales in the trial balance.
      await closeOutJournalEntries(tx, {
        // The whole family, so the reversal is the net the books still carry
        // for this invoice: deleting an invoice that had already been edited
        // used to reverse the standing entry and the corrected one, doubling
        // the reversal and leaving revenue behind after the row was gone.
        referenceTypes: SALES_JE_FAMILY,
        referenceId: id,
        companyId: existing.companyId ?? "",
        reason: `حذف أمر البيع ${existing.invoiceNumber ?? id}`,
        reversalReferenceType: SALES_JE_REVERSAL,
      });

      // The delete is logged inside the transaction, before the row goes, with
      // the whole order as it was.
      await recordAudit(tx, {
        entity: "SalesOrder",
        entityId: id,
        action: "DELETE",
        before: { ...existing, deleteReason: deleteReason || null },
      });

      // Delete the order (cascades to items, installments via Prisma)
      await tx.salesOrder.delete({ where: { id } });
    }, { maxWait: 10000, timeout: 50000 });

    return NextResponse.json({ message: "تم حذف أمر البيع" });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return apiError(error.code, { ar: error.message, status: error.status });
    }
    if (error instanceof Error && error.message.startsWith(STOCK_BLOCKED)) {
      return apiError("STOCK_BLOCKED", {
        ar: "الكمية المتاحة في المخزون لا تكفي لعكس الفاتورة — لا يمكن إرجاع كمية تم صرفها",
        status: 409,
      });
    }
    console.error("Failed to delete sales order:", error);
    return errorResponse(error);
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// Deleting reverses stock, vouchers and the ledger; the default function limit
// kills that mid-way and the screen gets no answer at all.
export const maxDuration = 60;
