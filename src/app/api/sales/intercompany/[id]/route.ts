import { errorResponse, withApiErrors, authFailure } from "@/lib/api-errors";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { resolveTaxRate } from "@/lib/vat";
import { getGlobalVatRate } from "@/lib/vat-settings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import {
  icTreasuryMatch,
  internalCashAmount,
  postInterCompanyTreasury,
  reverseInterCompanyTreasury,
} from "@/lib/intercompany-treasury";
import { TreasuryError } from "@/lib/treasury";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import {
  computeCreditSplit,
  creditUsedNote,
  interCompanyPaymentNote,
  INTERCOMPANY_UPFRONT_NOTE,
} from "@/lib/customer-credit";

import {
  STOCK_BLOCKED,
  STOCK_CONFIRM_REQUIRED,
  StockShortfall,
  StockShortfallError,
  deductStockForSale,
} from "@/lib/stock-movement-helper";
import { getInventoryPolicy } from "@/lib/services/inventory/inventory-settings-service";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

interface InterItem {
  productId: string;
  quantity: number;
  internalPrice: number;
  customerPrice: number;
  costPrice?: number;
}

interface AccountRefs {
  cash: string;
  receivables: string;
  inventory: string;
  revenue: string;
  cogs: string;
}

async function getCompanyAccounts(tx: PrismaTx, companyId: string): Promise<AccountRefs> {
  const cash = await tx.account.findFirst({ where: { companyId, code: "1001" } });
  const receivables = await tx.account.findFirst({ where: { companyId, code: "1100" } });
  const inventory = await tx.account.findFirst({ where: { companyId, code: "1200" } });
  const revenue = await tx.account.findFirst({ where: { companyId, code: "4001" } });
  const cogs = await tx.account.findFirst({ where: { companyId, code: "5001" } });

  if (!cash || !receivables || !inventory || !revenue || !cogs) {
    throw new Error("ACCOUNT_CHART_MISSING");
  }
  return {
    cash: cash.id,
    receivables: receivables.id,
    inventory: inventory.id,
    revenue: revenue.id,
    cogs: cogs.id,
  };
}

async function PUT__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAction("sales", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id: orderId } = await params;
    const body = await request.json();
    const {
      fromCompanyId,
      toCompanyId,
      customerId,
      engineerId,
      orderType,
      paymentMethod,
      paidAmount,
      isTaxInvoice,
      taxRate,
      discount,
      discountType,
      notes,
      items,
      fromTreasuryId,
      toTreasuryId,
      confirmNegativeTreasury,
    } = body;

    if (
      !fromCompanyId || !toCompanyId || !customerId || !orderType || !paymentMethod ||
      fromCompanyId === toCompanyId ||
      !Array.isArray(items) || items.length === 0
    ) {
      return NextResponse.json({ error: "بيانات البيع الداخلي غير مكتملة", code: "INTERCOMPANY_FIELDS_REQUIRED" }, { status: 400 });
    }

    for (const item of items as InterItem[]) {
      if (
        !item.productId || !Number.isInteger(item.quantity) || item.quantity <= 0 ||
        !Number.isFinite(item.internalPrice) || item.internalPrice <= 0 ||
        !Number.isFinite(item.customerPrice) || item.customerPrice < 0 ||
        !Number.isFinite(Number(item.costPrice ?? 0)) || Number(item.costPrice ?? 0) < 0
      ) {
        return NextResponse.json({ error: "بنود البيع الداخلي غير صالحة: سعر الشراء الداخلي لا يمكن أن يكون صفرًا أو أقل", code: "INVALID_INTERCOMPANY_ITEMS" }, { status: 400 });
      }
    }

    const [fromCompany, toCompany, customer, engineer] = await Promise.all([
      prisma.company.findUnique({ where: { id: fromCompanyId }, select: { id: true } }),
      prisma.company.findUnique({ where: { id: toCompanyId }, select: { id: true } }),
      prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, remainingDebt: true } }),
      engineerId
        ? prisma.engineer.findUnique({ where: { id: engineerId }, select: { id: true } })
        : Promise.resolve(null),
    ]);
    if (!fromCompany) {
      return NextResponse.json({ error: "شركة المصدر غير موجودة", code: "FROM_COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!toCompany) {
      return NextResponse.json({ error: "شركة الوجهة غير موجودة", code: "TO_COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }
    if (engineerId && !engineer) {
      return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
    }
    // An intercompany order moves stock and money between two companies, so the
    // person editing it has to work in both — not just hold sales:edit.
    const foreignSource = crossCompanyResponse(actor as CompanyScopedActor, fromCompanyId);
    if (foreignSource) return foreignSource;
    const foreignTarget = crossCompanyResponse(actor as CompanyScopedActor, toCompanyId);
    if (foreignTarget) return foreignTarget;

    const productIds = items.map((item: InterItem) => item.productId);
    const distinctProducts = new Set(productIds);
    const foundProducts = await prisma.product.count({ where: { id: { in: productIds }, companyId: fromCompanyId } });
    if (foundProducts !== distinctProducts.size) {
      return NextResponse.json({ error: "منتج غير موجود في سجل منتجات شركة المصدر", code: "PRODUCT_NOT_FOUND" }, { status: 400 });
    }

    const defaultVatRate = isTaxInvoice ? await getGlobalVatRate() : undefined;
    const resolvedTaxRate = resolveTaxRate(isTaxInvoice, taxRate, defaultVatRate);
    const resolvedDiscountType = (discountType === "PERCENTAGE" ? "PERCENTAGE" : "FIXED") as "FIXED" | "PERCENTAGE";
    const requestedInternalPaid = Number(body.internalPaidAmount);
    const internalPaidAmount = Number.isFinite(requestedInternalPaid) ? Math.max(0, requestedInternalPaid) : 0;
    const internalPaymentMethod = String(body.internalPaymentMethod || "CREDIT");
    const paid = Number(paidAmount) || 0;

    const subtotal = (items as InterItem[]).reduce((s, it) => s + it.customerPrice * it.quantity, 0);
    const requestedDiscount = Math.max(0, Number(discount) || 0);
    const orderDiscount = resolvedDiscountType === "PERCENTAGE"
      ? subtotal * Math.min(requestedDiscount, 100) / 100
      : Math.min(requestedDiscount, subtotal);
    const taxable = Math.max(0, subtotal - orderDiscount);
    const total = Math.round((taxable + taxable * resolvedTaxRate / 100) * 100) / 100;
    const internalTotal = Math.round((items as InterItem[]).reduce(
      (s, it) => s + it.internalPrice * it.quantity,
      0
    ) * 100) / 100;
    const costTotal = Math.round((items as InterItem[]).reduce(
      (s, it) => s + (Number(it.costPrice) || 0) * it.quantity,
      0
    ) * 100) / 100;

    // Hoisted out of the transaction so the response can tell the client which
    // items this edit left below zero in the source warehouse.
    let acceptedShortfalls: StockShortfall[] = [];

    const result = await auditTransaction(async (tx: PrismaTx) => {
      const existing = await tx.salesOrder.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          customerId: true,
          companyId: true,
          paymentMethod: true,
          total: true,
          paidAmount: true,
          creditUsed: true,
          items: { include: { product: true } },
          installments: true,
        },
      });
      if (!existing) {
        throw new Error("ORDER_NOT_FOUND");
      }

      const invoice = await tx.interCompanyInvoice.findFirst({ where: { salesOrderId: orderId } });
      if (!invoice) {
        throw new Error("NOT_INTERCOMPANY");
      }

      // Preserve the treasuries used by the previous posting unless the edit
      // explicitly chooses new ones (or changes the companies).
      const liveLegs = await tx.treasuryTransaction.findMany({
        where: {
          description: { startsWith: icTreasuryMatch(invoice.invoiceNumber) },
          isDeleted: false,
          status: "POSTED",
          reversedTransactionId: null,
        },
        select: { direction: true, companyId: true, treasuryId: true },
      });
      const existingToTreasuryId =
        liveLegs.find((leg) => leg.companyId === toCompanyId && leg.direction === "OUT")?.treasuryId ?? null;
      const existingFromTreasuryId =
        liveLegs.find((leg) => leg.companyId === fromCompanyId && leg.direction === "IN")?.treasuryId ?? null;
      const resolvedFromTreasuryId =
        typeof fromTreasuryId === "string" && fromTreasuryId
          ? fromTreasuryId
          : existingFromTreasuryId;
      const resolvedToTreasuryId =
        typeof toTreasuryId === "string" && toTreasuryId
          ? toTreasuryId
          : existingToTreasuryId;

      const existingCustomer = await tx.customer.findUnique({ where: { id: existing.customerId! } });

      // Only the payments created by this internal invoice may be reversed.
      // Later manual payments against the same order stay on the statement and
      // are re-consumed as under-account credit by computeCreditSplit below.
      const icPaymentWhere = {
        customerId: existing.customerId!,
        OR: [
          { notes: { contains: `[IC] ${invoice.invoiceNumber}` } },
          { notes: creditUsedNote(orderId) },
          { notes: `${INTERCOMPANY_UPFRONT_NOTE} ${orderId}` },
        ],
      };
      const icPayments = await tx.customerPayment.findMany({
        where: icPaymentWhere,
        select: { amount: true },
      });
      const icPaidAmount = icPayments.reduce(
        (sum, payment) => sum + Math.max(0, Number(payment.amount) || 0),
        0,
      );

      // Original forward logic added: totalDebt += unpaid and
      // remainingDebt += unpaid + creditUsed. Derive `unpaid` from the internal
      // payments only, so manual payments made after the invoice are not undone.
      const existingCreditUsed = Math.max(0, Number(existing.creditUsed) || 0);
      const origUnpaid = existing.paymentMethod === "CASH"
        ? 0
        : Math.max(0, Number(existing.total) - icPaidAmount);
      const origDelta = origUnpaid + existingCreditUsed;

      // ══════════ REVERSAL ══════════
      // عكس ديون العميل الأصلية
      if (origDelta > 0 && existingCustomer) {
        const debtBefore = await tx.customer.findUnique({
          where: { id: existing.customerId! },
          select: { totalDebt: true, remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: existing.customerId! },
          data: {
            totalDebt: Math.max(0, (debtBefore?.totalDebt ?? 0) - origUnpaid),
            // No floor clamp: reversal re-instates any under-account credit.
            remainingDebt: (debtBefore?.remainingDebt ?? 0) - origDelta,
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: existing.customerId!, companyId: existing.companyId } },
          update: { balance: { decrement: origDelta } },
          create: { customerId: existing.customerId!, companyId: existing.companyId, balance: -origDelta },
        });
      }

      // احذف صفوف الدفع التي أنشأها هذا البيع الداخلي فقط؛ دفوعات العميل اللاحقة تبقى
      await tx.customerPayment.deleteMany({ where: icPaymentWhere });

      // حذف القيود المحاسبية للشركتين
      await reverseInterCompanyTreasury(tx, invoice.invoiceNumber, actor.id, { skipOwnEntry: true });
      await closeOutJournalEntries(tx, {
        referenceTypes: ["InterCompanyInvoice"],
        referenceId: invoice.id,
        companyId: invoice.fromCompanyId ?? "",
        reason: `إلغاء فاتورة بين الشركات ${invoice.invoiceNumber ?? invoice.id}`,
        reversalReferenceType: "INTERCOMPANY_REVERSAL",
      });
      await closeOutJournalEntries(tx, {
        // The whole sales family, so a cancellation after an edit reverses the
        // net the books still carry and never the same original twice.
        referenceTypes: ["SALES_ORDER", "SalesOrder", "SALES_ORDER_EDIT_REVERSAL", "SALES_ORDER_REVERSAL"],
        referenceId: orderId,
        companyId: invoice.fromCompanyId ?? "",
        reason: `إلغاء أمر البيع ${orderId}`,
        reversalReferenceType: "SALES_ORDER_REVERSAL",
      });

      // عكس حركات المخزون المرتبطة بالأمر
      const movements = await tx.stockMovement.findMany({ where: { referenceId: orderId } });
      for (const m of movements) {
        const inv = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: m.warehouseId, productId: m.productId } },
        });
        const base = inv?.quantity ?? 0;
        // عكس كل حركة على مصدرها الصحيح:
        //  - INTER_COMPANY_OUT: خصمت من المصدر → نعيدها للمصدر (+)
        //  - INTER_COMPANY_IN: أضافت للوجهة → نحذفها من الوجهة (−)
        //  - SALE_OUT: خصمت من الوجهة → نعيدها للوجهة (+)
        const addsBack = m.movementType === "SALE_OUT" || m.movementType === "INTER_COMPANY_OUT";
        const newQty = addsBack ? base + m.quantity : base - m.quantity;
        if (newQty < 0) {
          // عكس حركة خصم لا يجب أن يُسقط الرصيد تحت الصفر — يُرفض وقد تُرجَّع العملية كلها.
          throw new Error(`INSUFFICIENT_STOCK:${m.productId}`);
        }
        if (inv) {
          await tx.warehouseInventory.update({
            where: { warehouseId_productId: { warehouseId: m.warehouseId, productId: m.productId } },
            data: { quantity: newQty },
          });
        } else if (addsBack) {
          await tx.warehouseInventory.create({
            data: { warehouseId: m.warehouseId, productId: m.productId, quantity: m.quantity },
          });
        }
      }
      await tx.stockMovement.deleteMany({ where: { referenceId: orderId } });

      // حذف البنود والأقساط القديمة
      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: orderId } });
      await tx.installment.deleteMany({ where: { salesOrderId: orderId } });

      // ══════════ APPLY ══════════
      const warehouses = await tx.warehouse.findMany({
        where: { companyId: { in: [fromCompanyId, toCompanyId] }, isMain: true },
      });
      const sourceWarehouse = warehouses.find((w: { companyId: string }) => w.companyId === fromCompanyId);
      const targetWarehouse = warehouses.find((w: { companyId: string }) => w.companyId === toCompanyId);
      if (!sourceWarehouse || !targetWarehouse) {
        throw new Error("WAREHOUSE_NOT_FOUND");
      }

      // حدد تغطية الفاتورة الجديدة برصيد تحت الحساب الحالي للعميل
      const customerNow = await tx.customer.findUnique({
        where: { id: customerId },
        select: { remainingDebt: true },
      });
      const split = computeCreditSplit(total, customerNow?.remainingDebt ?? 0, paid, paymentMethod);

      await tx.salesOrder.update({
        where: { id: orderId },
        data: {
          companyId: toCompanyId,
          customerId,
          engineerId: engineerId || null,
          status: "CONFIRMED",
          categoryId: typeof body.categoryId === "string" && body.categoryId ? body.categoryId : null,
          orderType,
          paymentMethod,
          notes,
          discount: orderDiscount,
          discountType: resolvedDiscountType,
          taxRate: resolvedTaxRate,
          isTaxInvoice: Boolean(isTaxInvoice),
          total,
          paidAmount: split.paidAmount,
          creditUsed: split.creditUsed,
          paymentStatus: "PENDING",
          tradeInTotal: 0,
        },
      });

      if (invoice.fromCompanyId !== fromCompanyId || invoice.toCompanyId !== toCompanyId) {
        await tx.interCompanyInvoice.update({
          where: { id: invoice.id },
          data: {
            fromCompanyId,
            toCompanyId,
            total: internalTotal,
            notes: notes || null,
            internalPaymentMethod: internalPaymentMethod === "CASH" ? "CASH" : "CREDIT",
            internalPaidAmount: Math.min(internalPaidAmount, internalTotal),
          },
        });
      } else {
        await tx.interCompanyInvoice.update({
          where: { id: invoice.id },
          data: {
            total: internalTotal,
            notes: notes || null,
            internalPaymentMethod: internalPaymentMethod === "CASH" ? "CASH" : "CREDIT",
            internalPaidAmount: Math.min(internalPaidAmount, internalTotal),
          },
        });
      }

      // سحب المخزون من شركة المصدر
      // Runs AFTER the old movements were reversed above, so the shortfall the
      // user is warned about is the balance the item really ends on.
      acceptedShortfalls = await deductStockForSale(tx, {
        warehouseId: sourceWarehouse.id,
        lines: items as InterItem[],
        policy: await getInventoryPolicy(fromCompanyId, tx),
        confirmed: body.allowNegativeStock === true,
      });
      for (const item of items as InterItem[]) {
        await tx.stockMovement.create({
          data: {
            warehouseId: sourceWarehouse.id,
            productId: item.productId,
            quantity: item.quantity,
            movementType: "INTER_COMPANY_OUT",
            referenceId: orderId,
            notes: `تحويل داخلي من ${fromCompanyId} إلى ${toCompanyId}`,
          },
        });

        const tgt = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: item.productId } },
        });
        if (tgt) {
          await tx.warehouseInventory.update({
            where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: item.productId } },
            data: { quantity: tgt.quantity + item.quantity },
          });
        } else {
          await tx.warehouseInventory.create({
            data: { warehouseId: targetWarehouse.id, productId: item.productId, quantity: item.quantity },
          });
        }
        await tx.stockMovement.create({
          data: {
            warehouseId: targetWarehouse.id,
            productId: item.productId,
            quantity: item.quantity,
            movementType: "INTER_COMPANY_IN",
            referenceId: orderId,
            notes: `تحويل داخلي من ${fromCompanyId} إلى ${toCompanyId}`,
          },
        });
      }

      // تصريف المخزون من شركة الوجهة للعميل
      // الرصيد الهدف زاد للتو بحركة INTER_COMPANY_IN، فهذا تحقق سلامة لا فحص
      // توفر، ولا تُطبَّق عليه سياسة الرصيد السالب إطلاقًا.
      for (const item of items as InterItem[]) {
        const tgt = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: item.productId } },
        });
        if (!tgt || tgt.quantity < item.quantity) {
          throw new Error(`INSUFFICIENT_STOCK:${item.productId}`);
        }
        await tx.warehouseInventory.update({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: item.productId } },
          data: { quantity: tgt.quantity - item.quantity },
        });
        await tx.stockMovement.create({
          data: {
            warehouseId: targetWarehouse.id,
            productId: item.productId,
            quantity: item.quantity,
            movementType: "SALE_OUT",
            referenceId: orderId,
            notes: `بيع داخلي للعميل — ${orderId}`,
          },
        });
        await tx.salesOrderItem.create({
          data: {
            salesOrderId: orderId,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.customerPrice,
            discount: 0,
          },
        });
      }

      // ديون العميل حسب التغطية الفعلية (رصيد تحت الحساب أولاً ثم المدفوع النقدي)
      const remainingDelta = split.unpaid + split.creditUsed;
      if (remainingDelta > 0 || split.unpaid > 0) {
        await tx.customer.update({
          where: { id: customerId },
          data: {
            ...(split.unpaid > 0 ? { totalDebt: { increment: split.unpaid } } : {}),
            ...(remainingDelta > 0 ? { remainingDebt: { increment: remainingDelta } } : {}),
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId, companyId: toCompanyId } },
          update: { balance: { increment: remainingDelta } },
          create: { customerId, companyId: toCompanyId, balance: remainingDelta },
        });
      }

      // سجّل كيف تمت تغطية الفاتورة ليظهر في كشف حساب العميل بوضوح
      if (split.creditUsed > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId: toCompanyId,
            amount: split.creditUsed,
            paymentDate: new Date(),
            notes: interCompanyPaymentNote(invoice.invoiceNumber, orderId, creditUsedNote(orderId)),
          },
        });
      }
      if (paymentMethod !== "CASH" && split.cashUpfront > 0) {
        await tx.customerPayment.create({
          data: {
            customerId,
            companyId: toCompanyId,
            amount: split.cashUpfront,
            paymentDate: new Date(),
            notes: interCompanyPaymentNote(invoice.invoiceNumber, orderId, "دفع مبدئي"),
          },
        });
      }

      await recalculatePaymentStatus(tx, orderId);

      // القيود المحاسبية لشركة المصدر
      const srcAccounts = await getCompanyAccounts(tx, fromCompanyId);
      const suffix = uniqueSuffix();
      const srcEntryNumber = `JE-IC-${suffix}-1`;
      if (internalTotal > 0) {
        const srcCash = internalPaymentMethod === "CASH" ? internalTotal : Math.min(internalPaidAmount, internalTotal);
        const srcReceivable = internalTotal - srcCash;
        await tx.journalEntry.create({
          data: {
            companyId: fromCompanyId,
            entryNumber: srcEntryNumber,
            date: new Date(),
            description: `بيع داخلي إلى ${toCompanyId} — ${invoice.invoiceNumber}`,
            referenceType: "InterCompanyInvoice",
            referenceId: invoice.id,
            isVerified: true,
            items: {
              create: [
                ...(srcCash > 0 ? [{ accountId: srcAccounts.cash, debit: srcCash, credit: 0 }] : []),
                ...(srcReceivable > 0 ? [{ accountId: srcAccounts.receivables, debit: srcReceivable, credit: 0 }] : []),
                { accountId: srcAccounts.revenue, debit: 0, credit: internalTotal },
                ...(costTotal > 0 ? [
                  { accountId: srcAccounts.cogs, debit: costTotal, credit: 0 },
                  { accountId: srcAccounts.inventory, debit: 0, credit: costTotal },
                ] : []),
              ],
            },
          },
        });
      }

      // القيود المحاسبية لشركة الوجهة
      const tgtAccounts = await getCompanyAccounts(tx, toCompanyId);
      const tgtEntryNumber = `JE-IC-${suffix}-2`;
      const tgtCash = split.paidAmount;
      const tgtReceivable = total - tgtCash;
      // One order, one entry: the sales path posts the same order, so whichever
      // runs second must not add a second receivable and a second revenue line.
      const alreadyPostedForOrder = await tx.journalEntry.count({
        where: {
          companyId: toCompanyId,
          referenceId: orderId,
          referenceType: { in: ["SALES_ORDER", "SalesOrder"] },
        },
      });
      if (alreadyPostedForOrder > 0) {
        throw new AccountingError(
          "فاتورة البيع دي اترحّلت قبل كده لنفس الشركة — مفيش ترحيل تاني.",
          "ALREADY_POSTED",
          409,
        );
      }
      await tx.journalEntry.create({
        data: {
          companyId: toCompanyId,
          entryNumber: tgtEntryNumber,
          date: new Date(),
          description: `بيع للعميل + شراء داخلي من ${fromCompanyId} — ${orderId.slice(0, 8)}`,
          referenceType: "SALES_ORDER",
          referenceId: orderId,
          isVerified: true,
          items: {
            create: [
              ...(tgtCash > 0 ? [{ accountId: tgtAccounts.cash, debit: tgtCash, credit: 0 }] : []),
              ...(tgtReceivable > 0 ? [{ accountId: tgtAccounts.receivables, debit: tgtReceivable, credit: 0 }] : []),
              { accountId: tgtAccounts.revenue, debit: 0, credit: total },
              ...(internalTotal > 0 ? [{ accountId: tgtAccounts.cogs, debit: internalTotal, credit: 0 }] : []),
              { accountId: tgtAccounts.inventory, debit: 0, credit: internalTotal },
            ],
          },
        },
      });

      await postInterCompanyTreasury(tx, {
        invoiceNumber: invoice.invoiceNumber,
        fromCompanyId,
        toCompanyId,
        amount: internalCashAmount(internalPaymentMethod, internalPaidAmount, internalTotal),
        actorId: actor.id,
        fromTreasuryId: resolvedFromTreasuryId,
        toTreasuryId: resolvedToTreasuryId,
        confirmNegativeTreasury: confirmNegativeTreasury === true,
      });

      const finalOrder = await tx.salesOrder.findUnique({
        where: { id: orderId },
        include: {
          customer: true,
          company: true,
          items: { include: { product: true } },
        },
      });

      return { interInvoice: invoice, order: finalOrder, internalTotal, costTotal, total };
    }, { timeout: 50000 });

    // The invoice plus the deficits this edit was allowed to leave in the source
    // warehouse, so the UI can state the resulting balance.
    return NextResponse.json({ ...result, negativeStockShortfalls: acceptedShortfalls });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHART_MISSING") {
      return NextResponse.json({ error: "شجرة الحسابات غير مكتملة لإحدى الشركتين", code: "ACCOUNT_CHART_MISSING" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "ORDER_NOT_FOUND") {
      return NextResponse.json({ error: "أمر البيع غير موجود", code: "ORDER_NOT_FOUND" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "NOT_INTERCOMPANY") {
      return NextResponse.json({ error: "هذا الأمر ليس بيعًا داخليًا", code: "NOT_INTERCOMPANY" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "WAREHOUSE_NOT_FOUND") {
      return NextResponse.json({ error: "المستودع الرئيسي غير موجود لإحدى الشركتين", code: "WAREHOUSE_NOT_FOUND" }, { status: 400 });
    }
    if (error instanceof StockShortfallError) {
      if (error.code === STOCK_CONFIRM_REQUIRED) {
        return NextResponse.json(
          {
            error: "الكمية المطلوبة أكبر من المتاح — متأكد من التحويل برصيد سالب؟",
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
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return errorResponse(error);
  }
}

export const PUT = withApiErrors(PUT__raw);





/**
 * Delete an internal sale and undo everything it did: customer debt, the
 * payments it created, both companies' journal entries and the stock moves
 * (source gets the goods back, destination returns to its previous balance).
 */
async function DELETE__raw(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAction("sales", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "ليس لديك صلاحية حذف عملية بيع" : "انتهت جلستك أو لم تسجل الدخول. سجل الدخول من جديد.", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 });
    }
    const { id: orderId } = await params;

    await auditTransaction(async (tx: PrismaTx) => {
      const existing = await tx.salesOrder.findUnique({ where: { id: orderId } });
      if (!existing) throw new Error("ORDER_NOT_FOUND");
      const invoice = await tx.interCompanyInvoice.findFirst({ where: { salesOrderId: orderId } });
      if (!invoice) throw new Error("NOT_INTERCOMPANY");
      const returnsCount = await tx.returnTransaction.count({ where: { salesOrderId: orderId } });
      if (returnsCount > 0) throw new Error("HAS_RETURNS");

      const icPaymentWhere = {
        customerId: existing.customerId,
        OR: [
          { notes: { contains: `[IC] ${invoice.invoiceNumber}` } },
          { notes: creditUsedNote(orderId) },
          { notes: `${INTERCOMPANY_UPFRONT_NOTE} ${orderId}` },
        ],
      };
      const icPayments = await tx.customerPayment.findMany({ where: icPaymentWhere, select: { amount: true } });
      const icPaidAmount = icPayments.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0);
      const creditUsed = Math.max(0, Number(existing.creditUsed) || 0);
      const unpaid = existing.paymentMethod === "CASH" ? 0 : Math.max(0, Number(existing.total) - icPaidAmount);
      const delta = unpaid + creditUsed;

      if (delta > 0) {
        const before = await tx.customer.findUnique({
          where: { id: existing.customerId },
          select: { totalDebt: true, remainingDebt: true },
        });
        await tx.customer.update({
          where: { id: existing.customerId },
          data: {
            totalDebt: Math.max(0, (before?.totalDebt ?? 0) - unpaid),
            remainingDebt: (before?.remainingDebt ?? 0) - delta,
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
          update: { balance: { decrement: delta } },
          create: { customerId: existing.customerId, companyId: existing.companyId, balance: -delta },
        });
      }
      await tx.customerPayment.deleteMany({ where: icPaymentWhere });

      await reverseInterCompanyTreasury(tx, invoice.invoiceNumber, actor.id, { skipOwnEntry: true });
      await closeOutJournalEntries(tx, {
        referenceTypes: ["InterCompanyInvoice"],
        referenceId: invoice.id,
        companyId: invoice.fromCompanyId ?? "",
        reason: `إلغاء فاتورة بين الشركات ${invoice.invoiceNumber ?? invoice.id}`,
        reversalReferenceType: "INTERCOMPANY_REVERSAL",
      });
      await closeOutJournalEntries(tx, {
        // The whole sales family, so a cancellation after an edit reverses the
        // net the books still carry and never the same original twice.
        referenceTypes: ["SALES_ORDER", "SalesOrder", "SALES_ORDER_EDIT_REVERSAL", "SALES_ORDER_REVERSAL"],
        referenceId: orderId,
        companyId: invoice.fromCompanyId ?? "",
        reason: `إلغاء أمر البيع ${orderId}`,
        reversalReferenceType: "SALES_ORDER_REVERSAL",
      });

      // Give back first (source OUT, destination SALE_OUT), then take away the
      // destination IN, so the destination never dips below zero mid-way.
      const movements = await tx.stockMovement.findMany({ where: { referenceId: orderId } });
      const addsBack = (type: string) => type === "SALE_OUT" || type === "INTER_COMPANY_OUT";
      const ordered = [...movements].sort((a, b) => Number(addsBack(b.movementType)) - Number(addsBack(a.movementType)));
      for (const m of ordered) {
        const inv = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: m.warehouseId, productId: m.productId } },
        });
        const base = inv?.quantity ?? 0;
        const newQty = addsBack(m.movementType) ? base + m.quantity : base - m.quantity;
        if (newQty < 0) throw new Error(`INSUFFICIENT_STOCK:${m.productId}`);
        if (inv) {
          await tx.warehouseInventory.update({
            where: { warehouseId_productId: { warehouseId: m.warehouseId, productId: m.productId } },
            data: { quantity: newQty },
          });
        } else if (addsBack(m.movementType)) {
          await tx.warehouseInventory.create({ data: { warehouseId: m.warehouseId, productId: m.productId, quantity: m.quantity } });
        }
      }
      await tx.stockMovement.deleteMany({ where: { referenceId: orderId } });

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: orderId } });
      await tx.installment.deleteMany({ where: { salesOrderId: orderId } });
      await tx.interCompanyInvoice.delete({ where: { id: invoice.id } });
      await tx.salesOrder.delete({ where: { id: orderId } });
    }, { timeout: 50000 });

    return NextResponse.json({ message: "تم حذف البيع الداخلي وعكس المخزون والديون والقيود" });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "ORDER_NOT_FOUND") return NextResponse.json({ error: "أمر البيع غير موجود", code: "ORDER_NOT_FOUND" }, { status: 404 });
      if (error.message === "NOT_INTERCOMPANY") return NextResponse.json({ error: "هذا الأمر ليس بيعًا داخليًا", code: "NOT_INTERCOMPANY" }, { status: 400 });
      if (error.message === "HAS_RETURNS") return NextResponse.json({ error: "لا يمكن حذف البيع الداخلي لوجود مرتجعات عليه", code: "HAS_RETURNS" }, { status: 409 });
      if (error.message.startsWith("INSUFFICIENT_STOCK")) return NextResponse.json({ error: "لا يمكن عكس المخزون لأن الرصيد الحالي لا يكفي", code: STOCK_BLOCKED }, { status: 409 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return errorResponse(error);
  }
}

export const DELETE = withApiErrors(DELETE__raw);

// A delete touches stock, treasury and the ledger; Vercel kills a function at
// its default limit long before that finishes, and a killed function answers
// with nothing at all — which reads on screen as a button that did nothing.
export const maxDuration = 60;
