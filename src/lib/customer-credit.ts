// Customer "money under account" (رصيد تحت الحساب) logic.
//
// The credit balance is encoded inside Customer.remainingDebt: a positive value
// means the customer owes us (مدين), a negative value means they have money
// deposited under their account (دائن) that offsets future invoices/collections.
// This file is the single source of truth for how a sales order's total is
// covered when such a credit exists.

export interface CreditSplit {
  creditUsed: number; // portion of the order total covered by under-account money
  cashUpfront: number; // upfront cash paid on top of the credit (non-CASH orders)
  paidAmount: number; // creditUsed + cashUpfront
  unpaid: number; // remainder left as debt (total - paidAmount)
}

/** Credit available under the customer's account (0 when they owe us, >= 0 when they deposited money). */
export function availableCredit(remainingDebt: number): number {
  return Math.max(0, -remainingDebt);
}

export const CREDIT_USED_PREFIX = "خصم من رصيد تحت الحساب";
export const INTERCOMPANY_PAYMENT_PREFIX = "[IC]";
export const INTERCOMPANY_UPFRONT_NOTE = "دفع مبدئي مع فاتورة بيع";

export function creditUsedNote(orderId: string): string {
  return `${CREDIT_USED_PREFIX} — ${orderId}`;
}

export function isInterCompanyPaymentNote(notes: string | null | undefined): boolean {
  return Boolean(notes && notes.trimStart().startsWith(INTERCOMPANY_PAYMENT_PREFIX));
}

export function isCreditUsedNote(notes: string | null | undefined): boolean {
  if (!notes) return false;
  const trimmed = notes.trim();
  return trimmed.startsWith(CREDIT_USED_PREFIX) || isInterCompanyPaymentNote(trimmed);
}

export function interCompanyPaymentNote(invoiceNumber: string, orderId: string, label: string): string {
  return `${INTERCOMPANY_PAYMENT_PREFIX} ${invoiceNumber} — ${orderId} — ${label}`;
}

export function interCompanyOrderIdFromNotes(notes: string | null | undefined): string | null {
  if (!isInterCompanyPaymentNote(notes)) return null;
  const parts = (notes || "").split("—");
  const orderId = parts[1]?.trim() || "";
  return /^[A-Za-z0-9_-]{6,}$/.test(orderId) ? orderId : null;
}

export const SALES_ORDER_PAYMENT_PREFIX = "[SO]";

export function salesPaymentNote(orderId: string, label: string): string {
  return `${SALES_ORDER_PAYMENT_PREFIX} ${orderId} — ${label}`;
}

export function salesPaymentWhere(orderId: string) {
  return {
    OR: [
      { notes: { contains: `${SALES_ORDER_PAYMENT_PREFIX} ${orderId}` } },
      { notes: creditUsedNote(orderId) },
      { notes: `دفع مبدئي مع فاتورة بيع ${orderId}` },
      { notes: `دفع لفاتورة بيع ${orderId}` },
    ],
  };
}

/**
 * Split how an order `total` is covered when the customer has money under their
 * account, a trade-in value (قيمة الاستبدال), or both. The trade-in value
 * counts as customer coverage FIRST (they handed over an old machine as a
 * discount), then under-account credit, then any upfront cash.
 *
 * - CASH orders: the trade-in + credit + cash fully cover the total, so there
 *   is never any debt (paidAmount = total - tradeIn).
 * - CREDIT orders: trade-in and credit cover the first parts,
 *   an optional `upfrontPaid` cash covers the next part, and anything left
 *   becomes debt (unpaid).
 *
 * `paidAmount` still means money actually received (cash + under-account credit),
 * NOT the trade-in value; payment-status counts `tradeInTotal` separately.
 */
export function computeCreditSplit(
  total: number,
  remainingDebt: number,
  upfrontPaid: number,
  paymentMethod: string,
  tradeInPaid = 0,
): CreditSplit {
  const t = Math.max(0, total);
  const tradeIn = Math.min(Math.max(0, tradeInPaid), t);
  const afterTradeIn = t - tradeIn;
  const credit = availableCredit(remainingDebt);
  const creditUsed = Math.min(credit, afterTradeIn);

  if (paymentMethod === "CASH") {
    const cashUpfront = afterTradeIn - creditUsed;
    return { creditUsed, cashUpfront, paidAmount: creditUsed + cashUpfront, unpaid: 0 };
  }

  const cashUpfront = Math.min(Math.max(0, upfrontPaid), afterTradeIn - creditUsed);
  const paidAmount = creditUsed + cashUpfront;
  return { creditUsed, cashUpfront, paidAmount, unpaid: afterTradeIn - paidAmount };
}
/**
 * What a sales-order delete has to take back off the customer and the box.
 *
 * A collection made on the invoice itself is tied to the order by its note, so
 * `salesPaymentWhere` finds it and the delete reverses it voucher by voucher.
 * A collection made from the customer's screen ("تسجيل دفعة") carries no order
 * id: it is only spread over the invoices FIFO, so nothing links it to this
 * order and the delete has to work it out as `paidAmount` minus what is
 * actually linked. That share has no voucher of its own to reverse, so the
 * delete pays it back to the customer (a payment voucher for exactly that
 * share) and the invoice reversal then removes it again.
 *
 * `unpaidToReverse` is the part of the invoice the customer still owed, and
 * `collectedElsewhere` is the part a customer-level receipt had covered. Their
 * difference is what the customer's balance changes by once the refund and the
 * reversal are both applied, which is zero for a fully collected invoice.
 */
export function collectionSplitOnDelete(input: {
  paymentMethod: string;
  total: number;
  paidAmount: number;
  tradeInTotal: number;
  linkedCollected: number;
}): { collectedElsewhere: number; unpaidToReverse: number } {
  const total = Number(input.total) || 0;
  const paidAmount = Number(input.paidAmount) || 0;
  const tradeInTotal = Number(input.tradeInTotal) || 0;
  const linkedCollected = Math.max(0, Number(input.linkedCollected) || 0);
  // A cash invoice is fully paid at creation and never carries debt, so it has
  // nothing to take back here.
  if (input.paymentMethod === "CASH") {
    return { collectedElsewhere: 0, unpaidToReverse: 0 };
  }
  const collectedElsewhere = Math.max(0, paidAmount - linkedCollected);
  const unpaidToReverse = Math.max(
    0,
    total - tradeInTotal - Math.max(0, paidAmount - collectedElsewhere),
  );
  return { collectedElsewhere, unpaidToReverse };
}
