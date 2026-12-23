/**
 * «المصدر» على قيد اليومية: اسم عربي ونوع المستند، من غير ما يطلع منه
 * enum إنجليزي ولا id داخلي على ورقة المحاسب.
 *
 * اللوحة والطباعة كانت بتكتب: «المصدر: OPENING_BALANCE — company1»، لأن
 * الأرصدة الافتتاحية بتتخزن بالاسم ده ومرجعها id الشركة مش رقم مستند.
 */

export const REFERENCE_LABELS: Record<string, string> = {
  OPENING_BALANCE: "أرصدة افتتاحية",
  OPENING_BALANCE_ADJUST: "تصحيح أرصدة افتتاحية",
  OPENING_BALANCE_REVERSAL: "عكس أرصدة افتتاحية",
  OpeningBalance: "أرصدة افتتاحية",
  SALES_ORDER: "فاتورة بيع",
  Sale: "فاتورة بيع",
  PurchaseOrder: "فاتورة شراء",
  PurchaseInvoice: "فاتورة شراء",
  RETURN: "مرتجع",
  SETTLEMENT: "تسوية",
  CUSTOMER_PAYMENT: "دفعة عميل",
  SUPPLIER_PAYMENT: "دفعة مورد",
  TREASURY_TX: "حركة خزينة",
  EXPENSE_VOUCHER: "مصروف",
  Expense: "مصروف",
  PAYROLL_RUN: "صرف رواتب",
  PayrollDisbursement: "صرف رواتب",
  EMPLOYEE_ADVANCE: "سلفة موظف",
  WORKSHOP_TX: "حركة ورشة",
  WORKSHOP_HANDOVER: "تسليم ورشة",
  PRODUCT_OPENING_STOCK: "مخزون افتتاحي",
  STOCK_ADJUSTMENT: "تسوية مخزون",
  InterCompanyInvoice: "فاتورة بين الشركات",
  ManualEntry: "قيد يدوي",
};

/** اسم النوع بالعربي. نوع جديد مش في الخريطة بيقول «قيد من النظام»، مش الـenum. */
export const referenceLabel = (type: string | null): string =>
  type ? REFERENCE_LABELS[type] ?? "قيد من النظام" : "قيد يدوي";

/**
 * رقم مستند مش id سجل: القيد بيخزّن id السجل اللي جاله (cuid أو id شركة)،
 * وطباعة الـid ده مش بتقول للمحاسب حاجة. بنعرض الرقم اللي شكله رقم مستند
 * فعلاً (SO-2026-000045) وسايبه غيره.
 */
export const documentReference = (id: string | null): string | null =>
  id && /^[A-Za-z]{2,5}-[0-9]/.test(id) ? id : null;

export const sourceText = (detail: {
  referenceType: string | null;
  referenceId: string | null;
}): string => {
  if (!detail.referenceType) return "قيد يدوي";
  const reference = documentReference(detail.referenceId);
  return referenceLabel(detail.referenceType) + (reference ? ` — ${reference}` : "");
};
