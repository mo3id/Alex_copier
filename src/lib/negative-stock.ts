/**
 * «الرصيد مش كفاية» — said in full.
 *
 * The stock guard used to answer every refusal with one line: «الكمية المتاحة
 * لا تكفي». The accountant then had to hunt for the item, the warehouse and the
 * balance to know what to fix. This file builds the sentence the screen shows:
 * the item, the quantity the operation needs, the balance the warehouse really
 * has, and the step that unblocks it.
 */

export const NEGATIVE_STOCK_PREFIX = "NEGATIVE_STOCK:";

export interface NegativeStockDetails {
  /** What the person was doing: «إلغاء المرتجع», «اعتماد مرتجع المشتريات». */
  action: string;
  /** The document, when there is one: «RET-2026-000008». */
  document?: string | null;
  productName: string;
  /** The quantity the operation takes out of the warehouse. */
  quantity: number;
  /** The quantity the warehouse holds right now. */
  available: number;
  warehouseName?: string | null;
}

const formatQuantity = (value: number): string => {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
};

export function negativeStockMessage(details: NegativeStockDetails): string {
  const document = details.document ? ` ${details.document}` : "";
  const warehouse = details.warehouseName ? `مستودع «${details.warehouseName}»` : "المستودع";
  const shortage = Math.round((details.quantity - details.available) * 100) / 100;
  return (
    `مش ممكن ${details.action}${document}: صنف «${details.productName}» محتاج يخرج منه ${formatQuantity(details.quantity)} من ${warehouse}، `
    + `والرصيد الحالي ${formatQuantity(details.available)} — يعني ناقص ${formatQuantity(shortage)}. `
    + "النظام مش بيسمح برصيد سالب. التصحيح: عدّل رصيد الصنف في المستودع (تسوية مخزون بالزيادة) أو سجّل إذن استلام/شراء بالكمية الناقصة، "
    + "وبعدها أعد المحاولة."
  );
}

/** True when this error carries the detailed refusal above. */
export function isNegativeStockError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith(NEGATIVE_STOCK_PREFIX);
}

/** The sentence to show, without the transport prefix. */
export function negativeStockErrorText(error: Error): string {
  return error.message.slice(NEGATIVE_STOCK_PREFIX.length);
}
