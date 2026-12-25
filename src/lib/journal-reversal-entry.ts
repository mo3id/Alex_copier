/**
 * Is this journal entry a reversal rather than a document's own entry?
 *
 * Every delete or edit closes a document out with a reversal entry whose
 * reference type ends in REVERSAL (PurchaseOrderReversal, EXPENSE_VOUCHER_REVERSAL,
 * TREASURY_TX_REVERSAL …). The journal keeps both — that is the audit trail — but
 * a reader following the day's movements does not want the two halves of every
 * deleted document in the middle of the list. One rule, used by the list's filter
 * and by the badge on the row, so they can never disagree.
 */
export function isReversalReferenceType(referenceType: string | null | undefined): boolean {
  return /reversal/i.test(referenceType ?? "");
}

/** «عكس قيد حذف فاتورة الشراء PO-2026-0001» — the reason the reversal carries. */
export function reversalLabel(referenceType: string | null | undefined): string | null {
  if (!isReversalReferenceType(referenceType)) return null;
  return "عكس قيد";
}
