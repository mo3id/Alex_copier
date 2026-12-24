import { withApiErrors } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { NextResponse } from "next/server";
import { invoiceHeaderWarehouseName } from "@/lib/invoice-warehouse";
import { prisma } from "@/lib/prisma";
import { displayOrderReference } from "@/lib/order-reference";
import { requireAuth, requireAnyPage, requirePageAccess } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import type { Page } from "@/lib/permissions";
import {
  generateInvoiceHtml,
  generateReceiptHtml,
  type InvoiceData,
  type InvoiceDir,
  type InvoiceLang,
} from "@/lib/invoice-template";

/**
 * Each printed document belongs to the page that owns it. The finance page is
 * the accountant's broad allowance; anything else is gated on its own page, so
 * a sales employee prints sales orders without also reading purchase costs.
 */
const PRINT_PAGE_BY_TYPE: Record<string, Page> = {
  sale: "sales",
  purchase: "purchases",
  contract: "contracts",
  return: "returns",
};

async function GET__raw(request: Request) {
  try {
    const authed = await requireAuth();
    if (!authed) {
      return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type");
    const id = searchParams.get("id");
    const ownerPage = type ? PRINT_PAGE_BY_TYPE[type] : undefined;
    if (!ownerPage) {
      // Nothing printable was named, so there is no page to gate on: anyone
      // without the finance page is still refused, and the rest get a 400.
      const financeUser = await requirePageAccess("finance");
      if (!financeUser) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }
      return NextResponse.json(
        {
          error: "نوع المستند لازم يكون sale أو purchase أو contract أو return.", code: "INVALID_DOCUMENT_TYPE",
          allowedTypes: Object.keys(PRINT_PAGE_BY_TYPE),
        },
        { status: 400 }
      );
    }

    // The button lives on the document's own page (or finance), and the record
    // is still looked up inside the reader's company below.
    const user = await requireAnyPage("finance", ownerPage);
    if (!user) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (!id) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const format = searchParams.get("format") || "invoice";
    const lang: InvoiceLang = searchParams.get("lang") === "en" ? "en" : "ar";
    const dirParam = searchParams.get("dir");
    const dir: InvoiceDir =
      dirParam === "ltr" || dirParam === "rtl" ? dirParam : lang === "en" ? "ltr" : "rtl";

    const companyId = companyScopeFilter(user as CompanyScopedActor);
    const where = { id, ...(companyId ? { companyId } : {}) };
    let invoiceData: InvoiceData | null = null;

    if (type === "sale") {
      const order = await prisma.salesOrder.findUnique({
        where,
        include: {
          company: true,
          customer: true,
          engineer: true,
          items: { include: { product: true, tradeInProduct: true, warehouse: { select: { name: true } } } },
          tradeInItems: { include: { product: true } },
        },
      });
      if (!order) {
        return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
      }

      const items = order.items.map((item) => ({
        name: item.product?.name || "منتج",
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: item.discount,
        // Which store the line left from, so the paper answers "من أنهي مستودع".
        warehouseName: item.warehouse?.name,
      }));

      const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
      // order.discount is a raw value: percent when discountType is PERCENTAGE, amount when FIXED
      const discountAmount = order.discountType === "PERCENTAGE"
        ? (subtotal * Math.min(order.discount, 100)) / 100
        : Math.min(order.discount, subtotal);
      const taxAmount = order.taxRate > 0 ? ((subtotal - discountAmount) * order.taxRate) / 100 : 0;

      const hasTradeIn = order.tradeInTotal > 0 || order.tradeInItems.length > 0 || order.items.some((it) => it.tradeInProductId);
      const subType = hasTradeIn ? "TRADE_IN" : order.orderType === "SPARE_PART_SALE" ? "SPARE_PART_SALE" : "MACHINE_SALE";

      // Show every item the customer handed over on the printed invoice.
      const tradeInLines = order.tradeInItems.map((line) =>
        `${line.product?.name || "صنف مستبدل"} × ${line.quantity} — ${formatNumberAr((line.quantity * line.unitValue))} ج.م`
      );
      for (const legacy of order.items.filter((it) => it.tradeInProduct)) {
        tradeInLines.push(`${legacy.tradeInProduct!.name} × 1 — ${formatNumberAr(Number(legacy.tradeInValue || 0))} ج.م`);
      }

      // T1/T2/T3: payment split, customer account, source warehouse
      const paidAmount = Number(order.paidAmount) || 0;
      const tradeInTotal = Number(order.tradeInTotal) || 0;
      const dueAmount = Math.max(0, Number(order.total) - tradeInTotal - paidAmount);
      const [mainWarehouse, lastPayment] = await Promise.all([
        prisma.warehouse.findFirst({
          where: { companyId: order.companyId, isMain: true },
          select: { name: true },
        }),
        prisma.customerPayment.findFirst({
          where: { customerId: order.customerId, companyId: order.companyId },
          orderBy: { paymentDate: "desc" },
          select: { amount: true, paymentDate: true },
        }),
      ]);

      const openOrders = order.customerId
        ? await prisma.salesOrder.findMany({
            where: {
              customerId: order.customerId,
              companyId: order.companyId,
              paymentStatus: { not: "PAID" },
            },
            select: { total: true, paidAmount: true },
          })
        : [];
      const customerDebt = Math.round(
        openOrders.reduce(
          (sum, row) => sum + Math.max(0, Number(row.total) - Number(row.paidAmount || 0)),
          0,
        ) * 100,
      ) / 100;

      invoiceData = {
        type: "sale",
        subType,
        id: order.id,
        // The invoice number is what the customer reads on the paper. The
        // internal reference is only a fallback for a row that has no number.
        referenceNumber: order.invoiceNumber || displayOrderReference(order.id, "SO"),
        date: order.orderDate?.toISOString() || order.createdAt.toISOString(),
        companyName: order.company?.nameAr || order.company?.name || "الشركة",
        companyLogoUrl: order.company?.logoUrl || undefined,
        companyAddress: order.company?.address || undefined,
        companyPhone: order.company?.phone || undefined,
        companyTaxNumber: order.company?.taxNumber || undefined,
        counterpartyName: order.customer?.name || "عميل",
        counterpartyAddress: order.customer?.address || undefined,
        counterpartyPhone: order.customer?.phone || undefined,
        counterpartyTaxNumber: order.customer?.taxNumber || undefined,
        items,
        subtotal,
        discount: order.discount,
        discountType: order.discountType,
        taxRate: order.taxRate,
        taxAmount,
        total: order.total,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        paidAmount,
        dueAmount,
        engineerName: order.engineer?.name || undefined,
        warehouseName: invoiceHeaderWarehouseName(
          items.map((item) => item.warehouseName),
          mainWarehouse?.name,
        ),
        // The printed invoice is the one document that goes to the customer, so
        // its balance block reads from the orders themselves — total minus what
        // was actually paid — not from the stored remainingDebt, which can drift
        // away from the movements (it printed «المستحق ١٠٠» on a fully paid
        // invoice). A balance that the movements do not support prints as zero.
        customerDebt,
        // «آخر دفعة» is the payment actually recorded on this order when there is
        // no CustomerPayment row: a cash invoice records paidAmount on the order.
        customerLastPayment: lastPayment
          ? { amount: Number(lastPayment.amount), date: lastPayment.paymentDate.toISOString() }
          : paidAmount > 0
            ? { amount: paidAmount, date: (order.orderDate ?? order.createdAt).toISOString() }
            : undefined,
        invoiceAddedDebt: order.paymentMethod === "CASH" ? 0 : dueAmount,
        notes: order.notes || undefined,
        extraFields: tradeInLines.length > 0
          ? tradeInLines.map((value, index) => ({ label: `صنف مستبدل ${index + 1}`, value }))
          : undefined,
      };
    } else if (type === "purchase") {
      const order = await prisma.purchaseOrder.findUnique({
        where,
        include: {
          company: true,
          supplier: true,
          items: { include: { product: true, warehouse: { select: { name: true } } } },
        },
      });
      if (!order) {
        return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
      }

      const items = order.items.map((item) => ({
        name: item.product?.name || "منتج",
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: 0,
        // Which store the line was received into.
        warehouseName: (item as { warehouse?: { name?: string } | null }).warehouse?.name,
      }));

      const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

      const pm = (order.paymentMethod as string) || "CREDIT";
      const paidAmount = Number(order.paidAmount ?? (pm === "CASH" ? order.total : 0));
      const dueAmount = Math.max(0, Number(order.total) - paidAmount);

      const [mainWarehouse, lastPayment] = await Promise.all([
        prisma.warehouse.findFirst({
          where: { companyId: order.companyId, isMain: true },
          select: { name: true },
        }),
        prisma.supplierPayment.findFirst({
          where: { supplierId: order.supplierId },
          orderBy: { paymentDate: "desc" },
          select: { amount: true, paymentDate: true },
        }),
      ]);

      invoiceData = {
        type: "purchase",
        id: order.id,
        referenceNumber: order.orderNumber || order.invoiceNumber || displayOrderReference(order.id, "PO"),
        date: order.orderDate?.toISOString() || order.createdAt.toISOString(),
        companyName: order.company?.nameAr || order.company?.name || "الشركة",
        companyLogoUrl: order.company?.logoUrl || undefined,
        companyAddress: order.company?.address || undefined,
        companyPhone: order.company?.phone || undefined,
        companyTaxNumber: order.company?.taxNumber || undefined,
        counterpartyName: order.supplier?.name || "مورد",
        counterpartyAddress: order.supplier?.address || undefined,
        counterpartyPhone: order.supplier?.phone || undefined,
        items,
        subtotal,
        discount: 0,
        taxRate: 0,
        taxAmount: 0,
        total: order.total,
        paymentMethod: pm,
        paymentStatus: order.paymentStatus || (dueAmount <= 0 ? "PAID" : paidAmount > 0 ? "PARTIAL" : "PENDING"),
        paidAmount,
        dueAmount,
        warehouseName: invoiceHeaderWarehouseName(
          items.map((item) => item.warehouseName),
          mainWarehouse?.name,
        ),
        customerLastPayment: lastPayment
          ? { amount: Number(lastPayment.amount), date: lastPayment.paymentDate.toISOString() }
          : undefined,
        invoiceAddedDebt: pm === "CASH" ? 0 : dueAmount,
        notes: order.notes || undefined,
      };
    } else if (type === "contract") {
      const contract = await prisma.contract.findUnique({
        where,
        include: {
          customer: true,
          company: true,
          machines: { include: { machine: true } },
          _count: { select: { visits: true } },
        },
      });
      if (!contract) {
        return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
      }

      const machineNames = contract.machines
        .map((m) => m.machine?.serialNumber || "")
        .filter(Boolean)
        .join(", ");

      const CYCLE_LABELS: Record<string, string> = {
        MONTHLY: "شهري",
        HALF_YEARLY: "نصف سنوي",
        QUARTERLY: "ربع سنوي",
        YEARLY: "سنوي",
      };
      const TYPE_LABELS: Record<string, string> = {
        MAINTENANCE_ONLY: "صيانة فقط",
        MAINTENANCE_AND_PARTS: "صيانة وقطع غيار",
        MAINTENANCE_AND_PRINTING: "صيانة وطباعة",
        RENTAL: "إيجار",
        VISIT: "زيارة",
        ARCHIVE: "ارشيف",
        WARRANTY: "ضمان",
        CONTRACT_REQUIRED: "مطلوب عقد",
      };

      invoiceData = {
        type: "contract",
        id: contract.id,
        referenceNumber: contract.contractNumber,
        date: contract.startDate.toISOString(),
        // The paper carries the company that owns the contract, never a name
        // typed into the template: the client's own letterhead is the point.
        companyName: contract.company?.nameAr || contract.company?.name || "",
        companyLogoUrl: contract.company?.logoUrl || undefined,
        companyAddress: contract.company?.address || undefined,
        companyPhone: contract.company?.phone || undefined,
        companyTaxNumber: contract.company?.taxNumber || undefined,
        counterpartyName: contract.customer?.name || "عميل",
        counterpartyAddress: contract.customer?.address || undefined,
        counterpartyPhone: contract.customer?.phone || undefined,
        counterpartyTaxNumber: contract.customer?.taxNumber || undefined,
        items: [{ name: `عقد ${TYPE_LABELS[contract.contractType] || contract.contractType}`, quantity: 1, unitPrice: contract.value, discount: 0 }],
        subtotal: contract.value,
        discount: 0,
        taxRate: 0,
        taxAmount: 0,
        total: contract.value,
        extraFields: [
          { label: "رقم العقد", value: contract.contractNumber },
          { label: "الفترة", value: CYCLE_LABELS[contract.billingCycle] || contract.billingCycle },
          { label: "تاريخ البداية", value: new Date(contract.startDate).toLocaleDateString("ar-EG-u-nu-latn") },
          { label: "تاريخ النهاية", value: new Date(contract.endDate).toLocaleDateString("ar-EG-u-nu-latn") },
          { label: "المبلغ المدفوع", value: `${formatNumberAr(contract.amountPaid)} ج.م` },
          ...(machineNames ? [{ label: "الأجهزة", value: machineNames }] : []),
        ],
        notes: contract.notes || undefined,
      };
    } else if (type === "return") {
      const ret = await prisma.returnTransaction.findUnique({
        where,
        include: {
          company: true,
          customer: true,
          supplier: true,
          product: true,
          warehouse: true,
          salesOrder: true,
          salesOrderItem: true,
          purchaseOrder: { select: { id: true } },
        },
      });
      if (!ret) {
        return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
      }

      const items = ret.product
        ? [{ name: ret.product.name, quantity: ret.quantity, unitPrice: ret.unitPrice, discount: 0 }]
        : [];

      invoiceData = {
        type: "return",
        id: ret.id,
        referenceNumber: ret.returnNumber?.trim() || `RET-${ret.id.slice(-8).toUpperCase()}`,
        date: ret.createdAt.toISOString(),
        companyName: ret.company?.nameAr || ret.company?.name || "الشركة",
        companyLogoUrl: ret.company?.logoUrl || undefined,
        companyAddress: ret.company?.address || undefined,
        companyPhone: ret.company?.phone || undefined,
        companyTaxNumber: ret.company?.taxNumber || undefined,
        counterpartyName: ret.customer?.name || ret.supplier?.name || "—",
        counterpartyAddress: ret.customer?.address || undefined,
        counterpartyPhone: ret.customer?.phone || undefined,
        counterpartyTaxNumber: ret.customer?.taxNumber || undefined,
        items,
        subtotal: ret.total,
        discount: 0,
        taxRate: 0,
        taxAmount: 0,
        total: ret.total,
        notes: ret.reason || undefined,
        extraFields: [
          { label: "النوع", value: ret.type === "SALE_RETURN" ? "مرتجع مبيعات" : "مرتجع مشتريات" },
          { label: "المستودع", value: ret.warehouse?.name || "—" },
          { label: "الحالة", value: ({ PENDING: lang === "en" ? "Pending" : "معلق", APPROVED: lang === "en" ? "Approved" : "معتمد", REJECTED: lang === "en" ? "Rejected" : "مرفوض", COMPLETED: lang === "en" ? "Completed" : "مكتمل" } as Record<string, string>)[ret.status] || ret.status },
          ...(ret.salesOrder ? [{ label: "فاتورة البيع", value: ret.salesOrder.invoiceNumber || displayOrderReference(ret.salesOrder.id, "SO") }] : []),
          ...(ret.purchaseOrder ? [{ label: "فاتورة الشراء", value: displayOrderReference(ret.purchaseOrder.id, "PO") }] : []),
        ],
      };
    }

    if (!invoiceData) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    invoiceData.lang = lang;
    invoiceData.dir = dir;

    const html =
      format === "receipt58"
        ? generateReceiptHtml(invoiceData, 58)
        : format === "receipt80" || format === "receipt"
          ? generateReceiptHtml(invoiceData, 80)
          : generateInvoiceHtml(invoiceData);

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to generate invoice:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
