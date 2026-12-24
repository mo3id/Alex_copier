import { withApiErrors, authFailure } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { findOrCreateMainWarehouse, PurchaseStockReversalError, receivePurchaseIntoStock, reversePurchaseFromStock, syncPurchaseStockAfterEdit } from "@/lib/stock-movement-helper";
import { normalizePurchaseItems } from "@/lib/purchase-items";
import { landedCostByProduct } from "@/lib/purchase-landed-cost";
import { traceError } from "@/lib/prisma-errors";
import { computePurchaseTotals, PurchasePricingError } from "@/lib/purchase-pricing";
import { reversePurchaseShipping, syncPurchaseShipping } from "@/lib/purchase-shipping";
import { reversePurchasePayment, syncPurchasePayment } from "@/lib/purchase-payment";
import { closeOutPurchaseJournal, syncPurchaseJournal, unreceiveRemovesJournal } from "@/lib/purchase-journal";
import { TreasuryError } from "@/lib/treasury";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { canViewCompanyReport } from "@/lib/company-scope";

function stockReversalRefusal(error: PurchaseStockReversalError) {
  const product = error.productName ? `الصنف «${error.productName}»` : "أحد الأصناف";
  const warehouse = error.warehouseName ? ` في مستودع «${error.warehouseName}»` : " في مستودع الاستلام";
  const format = (value: number) => formatNumberAr(value);
  return NextResponse.json({
    code: "INSUFFICIENT_STOCK",
    error: `لم يتم عكس استلام أمر الشراء. المتاح من ${product}${warehouse} ${format(error.available)}، والمطلوب للعكس ${format(error.requested)}. راجع حركات الصنف في مستودع الاستلام مع مسؤول المخزون قبل إعادة المحاولة.`,
  }, { status: 409 });
}

const PAYMENT_METHOD_VALUES = new Set(["CASH", "CREDIT"]);

function normalizePurchasePayment(input: {
  paymentMethod?: unknown;
  paidAmount?: unknown;
  total: number;
  existingMethod?: string | null;
  existingPaid?: number | null;
}): { paymentMethod: "CASH" | "CREDIT"; paymentStatus: "PENDING" | "PARTIAL" | "PAID"; paidAmount: number } {
  const rawMethod = typeof input.paymentMethod === "string" ? input.paymentMethod.trim().toUpperCase() : (input.existingMethod || "CASH");
  const paymentMethod = (PAYMENT_METHOD_VALUES.has(rawMethod) ? rawMethod : "CASH") as "CASH" | "CREDIT";
  const total = Number.isFinite(input.total) && input.total >= 0 ? input.total : 0;
  const provided = input.paidAmount !== undefined && input.paidAmount !== null && input.paidAmount !== "";
  let paidAmountRaw = provided ? Number(input.paidAmount) : NaN;
  if (!Number.isFinite(paidAmountRaw)) {
    // CASH defaults to fully paid; CREDIT keeps existing paid amount when method unchanged, else 0.
    if (paymentMethod === "CASH") paidAmountRaw = total;
    else if (input.existingMethod === paymentMethod && input.existingPaid != null) paidAmountRaw = Number(input.existingPaid);
    else paidAmountRaw = 0;
  }
  paidAmountRaw = Math.max(0, Math.min(paidAmountRaw, total));

  // CASH is settled in full the moment it is recorded: the payment voucher posts
  // the whole total, so the order has to say the same thing. Letting an explicit
  // paidAmount win here left an edited cash order marked unpaid (PENDING) while
  // the treasury had already paid it.
  const paidAmount = paymentMethod === "CASH" ? total : paidAmountRaw;
  let paymentStatus: "PENDING" | "PARTIAL" | "PAID" = "PENDING";
  if (paidAmount >= total && total > 0) paymentStatus = "PAID";
  else if (paidAmount > 0) paymentStatus = "PARTIAL";
  else paymentStatus = "PENDING";
  return { paymentMethod, paymentStatus, paidAmount };
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("purchases");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { supplier: true, company: true, items: { include: { product: true } } },
    });
    if (!po) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    if (!canActOnCompany(user as CompanyScopedActor, po.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json(po);
  } catch {
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("purchases", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { id: true, orderNumber: true, companyId: true, supplierId: true, invoiceNumber: true, status: true, total: true, discountType: true, discountValue: true, shippingCost: true, shippingTreasuryId: true, paymentTreasuryId: true, discountAmount: true, orderDate: true, paymentMethod: true, paymentStatus: true, paidAmount: true, items: { select: { productId: true, quantity: true, unitPrice: true } } },
    });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "أمر الشراء هذا يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const body = await request.json();
    const { items, paymentMethod: rawPaymentMethod, paidAmount: rawPaidAmount, ...data } = body;
    // An unknown method is refused by name instead of being read as cash.
    const wantedMethod = typeof rawPaymentMethod === "string" ? rawPaymentMethod.trim().toUpperCase() : "";
    if (wantedMethod && !PAYMENT_METHOD_VALUES.has(wantedMethod)) {
      return NextResponse.json(
        { error: "طريقة الدفع غير معروفة — المسموح: كاش أو أجل.", code: "INVALID_PAYMENT_METHOD", field: "paymentMethod" },
        { status: 400 },
      );
    }
    // A date arrives as text. Handing that text straight to the database made
    // every edit that carried a date fail with «تعذر التعديل», whatever else the
    // edit changed, so it is parsed here exactly as the create path parses it.
    if (data.orderDate !== undefined) {
      const parsedOrderDate = data.orderDate ? new Date(String(data.orderDate)) : null;
      if (!parsedOrderDate || Number.isNaN(parsedOrderDate.getTime())) {
        return NextResponse.json({ error: "تاريخ أمر الشراء غير صالح.", code: "INVALID_ORDER_DATE" }, { status: 400 });
      }
      data.orderDate = parsedOrderDate;
    }
    const itemsProvided = Array.isArray(items);
    const normalizedItems = itemsProvided ? normalizePurchaseItems(items) : null;
    const invoiceNumber = data.invoiceNumber !== undefined ? (typeof data.invoiceNumber === "string" ? data.invoiceNumber.trim().slice(0, 120) : "") : undefined;
    if (itemsProvided && (!normalizedItems || normalizedItems.length === 0)) {
      return NextResponse.json(
        { error: "بنود أمر الشراء غير صالحة — تأكد من المنتج والكمية والسعر", code: "INVALID_ITEMS" },
        { status: 400 }
      );
    }
    const nextStatus =
      typeof data.status === "string" && data.status
        ? (data.status as "DRAFT" | "CONFIRMED" | "RECEIVED" | "CANCELLED")
        : existing.status;

    if (data.companyId !== undefined) {
      const company = await prisma.company.findUnique({ where: { id: data.companyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.supplierId !== undefined) {
      const supplier = await prisma.supplier.findUnique({ where: { id: data.supplierId }, select: { id: true, companyId: true } });
      if (!supplier) {
        return NextResponse.json({ error: "المورد غير موجود", code: "SUPPLIER_NOT_FOUND" }, { status: 400 });
      }
      const supplierTargetCompanyId =
        typeof data.companyId === "string" && data.companyId ? data.companyId : existing.companyId;
      if (supplierTargetCompanyId && supplier.companyId && supplier.companyId !== supplierTargetCompanyId) {
        return NextResponse.json(
          {
            error: "المورد تابع لشركة تانية، فمينفعش يتحط على أمر شراء في الشركة المختارة. اختار مورد من نفس الشركة أو أضف المورد عليها.",
            code: "SUPPLIER_COMPANY_MISMATCH",
          },
          { status: 400 },
        );
      }
    }
    if (normalizedItems && normalizedItems.length > 0) {
      const ids = normalizedItems.map((item) => item.productId);
      const distinct = new Set(ids);
      if (distinct.size > 0) {
        const found = await prisma.product.count({ where: { id: { in: [...distinct] } } });
        if (found !== distinct.size) {
          return NextResponse.json({ error: "منتج غير موجود في سطر المنتجات", code: "PRODUCT_NOT_FOUND" }, { status: 400 });
        }
        const targetCompanyId = typeof data.companyId === "string" && data.companyId ? data.companyId : existing.companyId;
        const companyMismatch = await prisma.product.count({ where: { id: { in: [...distinct] }, companyId: { not: targetCompanyId } } });
        if (companyMismatch > 0) {
          return NextResponse.json({ error: "بعض المنتجات لا تنتمي للشركة المختارة", code: "PRODUCT_COMPANY_MISMATCH" }, { status: 400 });
        }
      }
    }

    const companyId = typeof data.companyId === "string" && data.companyId ? data.companyId : existing.companyId;
    const supplierId = typeof data.supplierId === "string" && data.supplierId ? data.supplierId : existing.supplierId;
    const existingInvoiceNumber =
      "invoiceNumber" in existing && typeof existing.invoiceNumber === "string"
        ? existing.invoiceNumber
        : "";
    const finalInvoiceNumber = invoiceNumber !== undefined ? invoiceNumber : existingInvoiceNumber;
    if (finalInvoiceNumber) {
      const duplicate = await prisma.purchaseOrder.findFirst({
        where: { id: { not: id }, companyId, supplierId, invoiceNumber: finalInvoiceNumber, status: { not: "CANCELLED" } },
        select: { id: true },
      });
      if (duplicate) {
        return NextResponse.json({ error: "رقم بيان/فاتورة المورد مسجل بالفعل لهذا المورد", code: "DUPLICATE_PURCHASE_INVOICE" }, { status: 409 });
      }
    }
    if (nextStatus === "RECEIVED" && !companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة عند استلام أمر الشراء", code: "COMPANY_REQUIRED_FOR_RECEIVE" }, { status: 400 });
    }

    const pricingTouched =
      normalizedItems !== null ||
      data.discountType !== undefined ||
      data.discountValue !== undefined ||
      data.shippingCost !== undefined;
    let pricing: ReturnType<typeof computePurchaseTotals> | null = null;
    if (pricingTouched) {
      const subtotal = (normalizedItems ?? existing.items).reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
      try {
        pricing = computePurchaseTotals({
          subtotal,
          discountType: data.discountType !== undefined ? data.discountType : existing.discountType,
          discountValue: data.discountValue !== undefined ? data.discountValue : existing.discountValue,
          shippingCost: data.shippingCost !== undefined ? data.shippingCost : existing.shippingCost,
        });
      } catch (e) {
        if (e instanceof PurchasePricingError) {
          return NextResponse.json({ error: e.message, code: e.code }, { status: 400 });
        }
        throw e;
      }
    }
    const total = pricing ? pricing.netTotal : undefined;
    const shippingTreasuryId =
      data.shippingTreasuryId !== undefined
        ? (typeof data.shippingTreasuryId === "string" && data.shippingTreasuryId ? data.shippingTreasuryId : null)
        : existing.shippingTreasuryId;
    const paymentTreasuryId =
      data.paymentTreasuryId !== undefined
        ? (typeof data.paymentTreasuryId === "string" && data.paymentTreasuryId ? data.paymentTreasuryId : null)
        : existing.paymentTreasuryId;
    const warnings: string[] = [];

    // Money already paid cannot be shrunk by editing the order: the treasury
    // holds the cash and the order would claim less than it cost. The purchase
    // list used to clamp the paid amount down to the new total silently, so the
    // recorded payment changed without anyone being told. Same rule as sales.
    // A credit order keeps its recorded payments: they are money in the
    // supplier's hands. A cash order pays its whole total at the treasury and the
    // edit reverses and re-posts that voucher with the new total, so its paid
    // figure follows the total by design — the cash moves with it, nothing is
    // lost. Only the credit case is refused.
    const alreadyPaid = Number(existing.paidAmount) || 0;
    const newTotal = total ?? (Number(existing.total) || 0);
    const keepsRecordedPayments = (existing.paymentMethod ?? "CASH") !== "CASH";
    if (keepsRecordedPayments && alreadyPaid > 0.01 && newTotal + 0.01 < alreadyPaid) {
      return NextResponse.json(
        {
          error: `أمر الشراء مدفوع عليه ${alreadyPaid.toFixed(2)} ج.م، فمينفعش إجماليه يبقى ${newTotal.toFixed(2)} ج.م. اعكس أو عدّل الدفعة الأول، أو خلّي الإجمالي أكبر من أو يساوي المدفوع.`,
          code: "TOTAL_BELOW_PAID",
          paidAmount: Math.round(alreadyPaid * 100) / 100,
          requestedTotal: newTotal,
        },
        { status: 409 },
      );
    }

    const paymentProvided = rawPaymentMethod !== undefined || rawPaidAmount !== undefined || total !== undefined;
    const payment = paymentProvided || !existing.paymentMethod
      ? normalizePurchasePayment({
          paymentMethod: rawPaymentMethod ?? existing.paymentMethod,
          paidAmount: rawPaidAmount,
          total: total ?? existing.total ?? 0,
          existingMethod: existing.paymentMethod,
          existingPaid: existing.paidAmount,
        })
      : null;

    const wasReceived = existing.status === "RECEIVED";
    const becomesReceived = nextStatus === "RECEIVED";

    claimAudit("PurchaseOrder");

    const po = await auditTransaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(data.companyId !== undefined ? { companyId: data.companyId } : {}),
          ...(data.supplierId !== undefined ? { supplierId: data.supplierId } : {}),
          ...(invoiceNumber !== undefined ? { invoiceNumber: invoiceNumber || null } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.orderDate !== undefined ? { orderDate: data.orderDate as Date } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(total !== undefined ? { total } : {}),
          ...(pricing
            ? {
                discountType: pricing.discountType,
                discountValue: pricing.discountValue,
                discountAmount: pricing.discountAmount,
                shippingCost: pricing.shippingCost,
              }
            : {}),
          ...(data.shippingTreasuryId !== undefined ? { shippingTreasuryId } : {}),
          ...(data.paymentTreasuryId !== undefined ? { paymentTreasuryId } : {}),
          ...(payment ? { paymentMethod: payment.paymentMethod, paymentStatus: payment.paymentStatus, paidAmount: payment.paidAmount } : {}),
          ...(normalizedItems
            ? {
                items: {
                  deleteMany: {},
                  create: normalizedItems.map((item) => ({
                    productId: item.productId,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                  })),
                },
              }
            : undefined),
        },
        include: {
          supplier: true,
          company: true,
          items: { include: { product: true } },
          invoices: true,
        },
      });

      const paid = await syncPurchasePayment(
        tx,
        {
          id: updated.id,
          orderNumber: updated.orderNumber,
          supplierId: updated.supplierId,
          companyId: updated.companyId,
          orderDate: updated.orderDate,
          invoiceNumber: updated.invoiceNumber,
          total: updated.total,
          paymentMethod: updated.paymentMethod || "CREDIT",
          paidAmount: updated.paidAmount ?? 0,
          status: updated.status,
          paymentTreasuryId,
        },
        actor.id,
          readOverdraftConfirmation(body),
        );
      warnings.push(...paid.warnings);
      if (paid.treasuryId && paid.treasuryId !== updated.paymentTreasuryId) {
        await tx.purchaseOrder.update({ where: { id }, data: { paymentTreasuryId: paid.treasuryId } });
      }

      // مصاريف النقل تتبع الفاتورة: تتغير/تنعكس في الخزينة مع تعديلها أو إلغائها.
      const shippingInvolved = (updated.shippingCost ?? 0) > 0 || (existing.shippingCost ?? 0) > 0;
      if (shippingInvolved && (pricing || data.status !== undefined || data.shippingTreasuryId !== undefined || data.companyId !== undefined)) {
        const shipping = await syncPurchaseShipping(
          tx,
          {
            id: updated.id,
            companyId: updated.companyId,
            status: updated.status,
            orderDate: updated.orderDate,
            invoiceNumber: updated.invoiceNumber,
            orderNumber: updated.orderNumber,
            shippingCost: updated.shippingCost,
            shippingTreasuryId: updated.shippingTreasuryId,
          },
          actor.id,
          readOverdraftConfirmation(body),
        );
        warnings.push(...shipping.warnings);
        if (updated.shippingCost > 0 && shipping.treasuryId && shipping.treasuryId !== updated.shippingTreasuryId) {
          await tx.purchaseOrder.update({ where: { id }, data: { shippingTreasuryId: shipping.treasuryId } });
        }
      }

      if (wasReceived && becomesReceived) {
        // The order is already in stock: apply only the difference between the
        // old and new lines (a price-only edit touches no inventory at all).
        const oldWarehouse = await findOrCreateMainWarehouse(tx, existing.companyId);
        const newWarehouse = companyId === existing.companyId ? oldWarehouse : await findOrCreateMainWarehouse(tx, companyId);
        await syncPurchaseStockAfterEdit(tx, {
          purchaseOrderId: id,
          oldWarehouseId: oldWarehouse.id,
          newWarehouseId: newWarehouse.id,
          oldItems: existing.items,
          newItems: normalizedItems ?? existing.items,
          refreshPrices: Boolean(normalizedItems),
          landedCostByProduct: landedCostByProduct(updated.items, updated),
        });
      }

      if (becomesReceived && !wasReceived) {
        // Receiving an existing order follows the lines: each one lands in the
        // store it names, and only a line that names none goes to the main one —
        // exactly what creating a received order already did.
        const mainWarehouse = await findOrCreateMainWarehouse(tx, companyId);
        const receiptLines = (normalizedItems ?? existing.items) as unknown as {
          productId: string;
          quantity: number;
          unitPrice: number;
          warehouseId?: string | null;
        }[];
        const byWarehouse = new Map<string, { productId: string; quantity: number; unitPrice: number }[]>();
        for (const line of receiptLines) {
          const warehouseId = line.warehouseId || mainWarehouse.id;
          const list = byWarehouse.get(warehouseId) ?? [];
          list.push({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice });
          byWarehouse.set(warehouseId, list);
        }
        for (const [warehouseId, items] of byWarehouse) {
          await receivePurchaseIntoStock(tx, {
            purchaseOrderId: id,
            warehouseId,
            items,
            orderLabel: existing.orderNumber,
            landedCostByProduct: landedCostByProduct(updated.items, updated),
          });
        }
      }

      if (unreceiveRemovesJournal(wasReceived, becomesReceived)) {
        await reversePurchaseFromStock(tx, id, existing.orderNumber);
        // Un-receiving takes the goods back out, so the invoice entry that
        // booked them into inventory comes off the books with them: leaving it
        // would show stock on the balance sheet that is not in the warehouse.
        // Receiving the order again rebuilds it from the order's state.
        await closeOutPurchaseJournal(tx, id, existing.companyId, `إلغاء استلام أمر الشراء ${existing.orderNumber}`);
      } else {
        warnings.push(
          ...(await syncPurchaseJournal(tx, {
            id: updated.id,
            orderNumber: updated.orderNumber,
            companyId: updated.companyId,
            orderDate: updated.orderDate,
            invoiceNumber: updated.invoiceNumber,
            status: updated.status,
            total: updated.total,
            discountAmount: updated.discountAmount ?? 0,
            shippingCost: updated.shippingCost ?? 0,
            paidAmount: updated.paidAmount ?? 0,
          })),
        );
      }

      const after = await tx.purchaseOrder.findUnique({
        where: { id },
        include: { supplier: true, company: true, items: { include: { product: true } }, invoices: true },
      });

      await recordAudit(tx, { entity: "PurchaseOrder", entityId: id, action: "UPDATE", before: existing, after });

      return after;
    }, { maxWait: 10000, timeout: 50000 });

    const uniqueWarnings = [...new Set(warnings)];
    return NextResponse.json(uniqueWarnings.length ? { ...po, warnings: uniqueWarnings } : po);
  } catch (error: unknown) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const prismaError = error as { code?: string; meta?: { target?: string | string[] } } | null;
    if (prismaError?.code === "P2002") {
      const target = String(prismaError.meta?.target || "");
      if (target.includes("invoiceNumber")) {
        return NextResponse.json({ error: "رقم بيان/فاتورة المورد مسجل بالفعل لهذا المورد", code: "DUPLICATE_PURCHASE_INVOICE" }, { status: 409 });
      }
    }
    if (error instanceof PurchaseStockReversalError) return stockReversalRefusal(error);
    if (error instanceof Error && error.message.startsWith("INSUFFICIENT_STOCK")) {
      return NextResponse.json({ error: "الكمية المتاحة في المخزون لا تكفي لهذا التعديل — لا يسمح بتعديل سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[purchases:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("purchases", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    // The dialog asks why; the reason goes beside the invoice it removes.
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
    const deleteReason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const existing = await prisma.purchaseOrder.findUnique({ where: { id }, select: { id: true, status: true, companyId: true, orderNumber: true } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "أمر الشراء هذا يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    claimAudit("PurchaseOrder");

    await auditTransaction(async (tx) => {
      if (existing.status === "RECEIVED") {
        await reversePurchaseFromStock(tx, id, existing.orderNumber);
      }
      await reversePurchasePayment(tx, id, actor.id, "حذف فاتورة الشراء");
      await tx.supplierPayment.deleteMany({ where: { purchaseOrderId: id } });
      await reversePurchaseShipping(tx, id, actor.id, "حذف فاتورة الشراء");
      await closeOutPurchaseJournal(tx, id, existing.companyId, `حذف فاتورة الشراء ${existing.orderNumber}`);

      // Logged before the row goes, with the whole invoice as it was.
      const before = await tx.purchaseOrder.findUnique({
        where: { id },
        include: { supplier: true, items: { include: { product: true } } },
      });
      await recordAudit(tx, {
        entity: "PurchaseOrder",
        entityId: id,
        action: "DELETE",
        before: { ...(before ?? {}), deleteReason: deleteReason || null },
      });

      await tx.purchaseOrder.delete({ where: { id } });
    }, { maxWait: 10000, timeout: 50000 });
    return NextResponse.json({ message: "تم الحذف" });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof PurchaseStockReversalError) return stockReversalRefusal(error);
    if (error instanceof Error && error.message.startsWith("INSUFFICIENT_STOCK")) {
      return NextResponse.json({ error: "الكمية المتاحة في المخزون لا تكفي لهذا التعديل — لا يسمح بتعديل سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A delete touches stock, treasury and the ledger; Vercel kills a function at
// its default limit long before that finishes, and a killed function answers
// with nothing at all — which reads on screen as a button that did nothing.
export const maxDuration = 60;
