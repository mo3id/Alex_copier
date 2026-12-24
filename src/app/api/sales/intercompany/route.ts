import { errorResponse, withApiErrors, authFailure } from "@/lib/api-errors";
import { resolveTaxRate } from "@/lib/vat";
import { getGlobalVatRate } from "@/lib/vat-settings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-number";

function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}
import { AccountingError } from "@/lib/accounting/journal";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { internalCashAmount, postInterCompanyCustomerCash, postInterCompanyTreasury } from "@/lib/intercompany-treasury";
import { TreasuryError } from "@/lib/treasury";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import {
  computeCreditSplit,
  creditUsedNote,
  interCompanyPaymentNote,
} from "@/lib/customer-credit";

import {
  STOCK_BLOCKED,
  STOCK_CONFIRM_REQUIRED,
  StockShortfall,
  StockShortfallError,
  deductStockForSale,
} from "@/lib/stock-movement-helper";
import { getInventoryPolicy } from "@/lib/services/inventory/inventory-settings-service";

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

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("sales", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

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
      return NextResponse.json({ error: "بيانات البيع الداخلي غير مكتملة (شركة المصدر وشركة الوجهة والعميل وطريقة الدفع وبند واحد على الأقل)", code: "INTERCOMPANY_FIELDS_REQUIRED" }, { status: 400 });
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

    const subtotal = (items as InterItem[]).reduce(
      (sum, item) => sum + item.quantity * item.customerPrice,
      0
    );
    const requestedDiscount = Math.max(0, Number(discount) || 0);
    const orderDiscount = resolvedDiscountType === "PERCENTAGE"
      ? subtotal * Math.min(requestedDiscount, 100) / 100
      : Math.min(requestedDiscount, subtotal);
    const taxable = Math.max(0, subtotal - orderDiscount);
    const total = Math.round((taxable + taxable * resolvedTaxRate / 100) * 100) / 100;

    const internalTotal = Math.round((items as InterItem[]).reduce(
      (sum, item) => sum + item.quantity * item.internalPrice,
      0
    ) * 100) / 100;
    const costTotal = Math.round((items as InterItem[]).reduce(
      (sum, item) => sum + item.quantity * (Number(item.costPrice) || 0),
      0
    ) * 100) / 100;

    // لا يمكن أن يتجاوز المبلغ المدفوع الإجمالي؛ ويُخصم رصيد تحت الحساب أولاً
    const split = computeCreditSplit(total, customer?.remainingDebt ?? 0, paid, paymentMethod);

    // Hoisted out of the transaction so the response can tell the client which
    // items went below zero in the source warehouse.
    let acceptedShortfalls: StockShortfall[] = [];
    const result = await auditTransaction(async (tx: PrismaTx) => {
      // The accountant quotes the sales sequence, so an internal sale takes the
      // same one (SO-2026-0000xx). The old random `IC-…` number read as a
      // different kind of document and could never be looked up in the register.
      const invoiceNumber = await nextDocumentNumber(tx as never, "SALE", new Date());
      const warehouses = await tx.warehouse.findMany({
        where: { companyId: { in: [fromCompanyId, toCompanyId] }, isMain: true },
      });
      const sourceWarehouse = warehouses.find((w: { companyId: string }) => w.companyId === fromCompanyId);
      const targetWarehouse = warehouses.find((w: { companyId: string }) => w.companyId === toCompanyId);
      if (!sourceWarehouse || !targetWarehouse) {
        throw new Error("WAREHOUSE_NOT_FOUND");
      }

      // أمر بيع خارجي من شركة الوجهة إلى العميل (يُنشأ أولًا ليُستعمل في تتبع كل الحركات)
      const order = await tx.salesOrder.create({
        data: {
          companyId: toCompanyId,
          customerId,
          // The destination invoice carries the sales sequence too: without it
          // the order showed an id-derived SO-2YXOR0HB that is not a document
          // number the accountant can find anywhere.
          invoiceNumber,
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
          orderDate: new Date(),
        },
      });

      // رابط فاتورة البيع الداخلي بأمر بيع الوجهة (للوصول إلى البنود في صفحة المشتريات)
      const interInvoice = await tx.interCompanyInvoice.create({
        data: {
          fromCompanyId,
          toCompanyId,
          invoiceNumber,
          total: internalTotal,
          invoiceDate: new Date(),
          notes: notes || null,
          salesOrderId: order.id,
          internalPaymentMethod: internalPaymentMethod === "CASH" ? "CASH" : "CREDIT",
          internalPaidAmount: Math.min(internalPaidAmount, internalTotal),
        },
      });

      // بداية: سحب المخزون من مستودع شركة المصدر
      // The policy comes from the SOURCE company: it is the source warehouse
      // that goes into deficit, whatever the destination's setting says.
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
            referenceId: order.id,
            notes: `تحويل داخلي من ${fromCompanyId} إلى ${toCompanyId}`,
          },
        });

        // إضافة المخزون لمستودع شركة الوجهة (يُستهلك مباشرة في البيع للعميل)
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
            referenceId: order.id,
            notes: `تحويل داخلي من ${fromCompanyId} إلى ${toCompanyId}`,
          },
        });
      }

      // تصريف المخزون من مستودع شركة الوجهة (نفس الوحدات المُستلمة داخليًا)
      // ملاحظة: الرصيد الهدف زاد للتو بحركة INTER_COMPANY_IN، لذلك هذا الحارس
      // تحقّق سلامة وليس فحص توفر — نقص هنا يعني خللاً في الحركات لا عجز مخزون.
      // ولهذا لا تُطبَّق عليه سياسة الرصيد السالب إطلاقًا.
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
            referenceId: order.id,
            notes: `بيع داخلي للعميل — ${order.id}`,
          },
        });
        await tx.salesOrderItem.create({
          data: {
            salesOrderId: order.id,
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
            notes: interCompanyPaymentNote(invoiceNumber, order.id, creditUsedNote(order.id)),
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
            notes: interCompanyPaymentNote(invoiceNumber, order.id, "دفع مبدئي"),
          },
        });
      }

      await recalculatePaymentStatus(tx, order.id);

      // القيود المحاسبية لشركة المصدر (البيع الداخلي)
      const srcAccounts = await getCompanyAccounts(tx, fromCompanyId);
      // The credit part of an internal sale is a balance with a sister company,
      // not with a customer: leaving it in 1100 «المدينون» mixed the two and made
      // the customer statement disagree with the account.
      const srcIntercompany = await tx.account.findFirst({
        where: { companyId: fromCompanyId, code: "1400", isActive: true },
        select: { id: true },
      });
      if (internalTotal > 0 && !srcIntercompany) {
        throw new AccountingError(
          "مش هنقدر نرحّل البيع الداخلي لأن دليل حسابات الشركة البائعة ناقص: حساب 1400 «جاري الشركات الشقيقة — مدين». ضيفه من دليل الحسابات ثم أعد البيع.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }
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
            description: `بيع داخلي إلى ${toCompanyId} — ${interInvoice.invoiceNumber}`,
            referenceType: "InterCompanyInvoice",
            referenceId: interInvoice.id,
            isVerified: true,
            items: {
              create: [
                ...(srcCash > 0 ? [{ accountId: srcAccounts.cash, debit: srcCash, credit: 0 }] : []),
                ...(srcReceivable > 0 && srcIntercompany
                  ? [{ accountId: srcIntercompany.id, debit: srcReceivable, credit: 0 }]
                  : []),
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

      // القيود المحاسبية لشركة الوجهة (شراء + بيع للعميل)
      const tgtAccounts = await getCompanyAccounts(tx, toCompanyId);
      // The destination buys the same goods it sells on: the purchase has to sit
      // on its own books as inventory against the sister company, or the seller's
      // receivable has no counterpart and the buyer's stock reads negative.
      const tgtIntercompany = await tx.account.findFirst({
        where: { companyId: toCompanyId, code: "2300", isActive: true },
        select: { id: true },
      });
      if (internalTotal > 0 && !tgtIntercompany) {
        throw new AccountingError(
          "مش هنقدر نرحّل البيع الداخلي لأن دليل حسابات الشركة المشترية ناقص: حساب 2300 «جاري الشركات الشقيقة — دائن». ضيفه من دليل الحسابات ثم أعد البيع.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }
      const tgtEntryNumber = `JE-IC-${suffix}-2`;
      const tgtCash = split.paidAmount;
      const tgtReceivable = total - tgtCash;
      // One order, one entry: the sales path posts the same order, so whichever
      // runs second must not add a second receivable and a second revenue line.
      const alreadyPostedForOrder = await tx.journalEntry.count({
        where: {
          companyId: toCompanyId,
          referenceId: order.id,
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
          description: `بيع للعميل + شراء داخلي من ${fromCompanyId} — ${(order as { orderNumber?: string | null }).orderNumber ?? order.id.slice(0, 8)}`,
          referenceType: "SALES_ORDER",
          referenceId: order.id,
          isVerified: true,
          items: {
            create: [
              ...(tgtCash > 0 ? [{ accountId: tgtAccounts.cash, debit: tgtCash, credit: 0 }] : []),
              ...(tgtReceivable > 0 ? [{ accountId: tgtAccounts.receivables, debit: tgtReceivable, credit: 0 }] : []),
              { accountId: tgtAccounts.revenue, debit: 0, credit: total },
              ...(internalTotal > 0 ? [{ accountId: tgtAccounts.cogs, debit: internalTotal, credit: 0 }] : []),
              { accountId: tgtAccounts.inventory, debit: 0, credit: internalTotal },
              ...(internalTotal > 0 && tgtIntercompany
                ? [
                    { accountId: tgtAccounts.inventory, debit: internalTotal, credit: 0 },
                    { accountId: tgtIntercompany.id, debit: 0, credit: internalTotal },
                  ]
                : []),
            ],
          },
        },
      });

      // نقدية العميل تدخل خزينة شركة الوجهة: القيد بيدين الصندوق، فلازم الخزينة
      // تستلم نفس المبلغ وإلا دفاتر الشركة تفضل فوق خزينتها بمبلغ كل بيع نقدي.
      await postInterCompanyCustomerCash(tx, {
        invoiceNumber,
        toCompanyId,
        customerId,
        amount: tgtCash,
        actorId: actor.id,
        treasuryId: typeof toTreasuryId === "string" && toTreasuryId ? toTreasuryId : null,
      });

      // الدفع الداخلي بين الشركتين يمر على الخزينة (صرف من الوجهة واستلام في المصدر)
      await postInterCompanyTreasury(tx, {
        invoiceNumber,
        fromCompanyId,
        toCompanyId,
        amount: internalCashAmount(internalPaymentMethod, internalPaidAmount, internalTotal),
        actorId: actor.id,
        fromTreasuryId: typeof fromTreasuryId === "string" && fromTreasuryId ? fromTreasuryId : null,
        toTreasuryId: typeof toTreasuryId === "string" && toTreasuryId ? toTreasuryId : null,
        confirmNegativeTreasury: confirmNegativeTreasury === true,
      });

      const finalOrder = await tx.salesOrder.findUnique({
        where: { id: order.id },
        include: {
          customer: true,
          company: true,
          items: { include: { product: true } },
        },
      });

      return { interInvoice, order: finalOrder, internalTotal, costTotal, total };
    }, { timeout: 120000 });

    // The invoice plus the deficits it was allowed to create in the source
    // warehouse, so the UI can state the resulting balance.
    return NextResponse.json({ ...result, negativeStockShortfalls: acceptedShortfalls }, { status: 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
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
    if (error instanceof Error && error.message === "ACCOUNT_CHART_MISSING") {
      return NextResponse.json({ error: "شجرة الحسابات غير مكتملة لإحدى الشركتين", code: "ACCOUNT_CHART_MISSING" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "WAREHOUSE_NOT_FOUND") {
      return NextResponse.json({ error: "المستودع الرئيسي غير موجود لإحدى الشركتين", code: "WAREHOUSE_NOT_FOUND" }, { status: 400 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return errorResponse(error);
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
