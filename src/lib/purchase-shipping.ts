import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  reverseTreasuryTransaction,
  validateTreasuryForCompany,
  type PrismaTx,
} from "@/lib/treasury";

/** Reverse every still-active treasury payment recorded against a purchase order's shipping. */
export async function reversePurchaseShipping(tx: PrismaTx, purchaseOrderId: string, actorId: string, reason: string) {
  const rows = await tx.treasuryTransaction.findMany({
    where: { purchaseOrderId, voucherType: "PAYMENT", status: "POSTED", reversedTransactionId: null, supplierPaymentId: null },
    select: { id: true },
  });
  for (const row of rows) {
    const done = await tx.treasuryTransaction.findUnique({ where: { reversedTransactionId: row.id }, select: { id: true } });
    if (!done) await reverseTreasuryTransaction(tx, row.id, actorId, reason);
  }
}

/**
 * The voucher lands in the treasury list where the accountant reads it by
 * number, so it must name the purchase order the way the screen does. An
 * invoice number is only a supplier-side reference; the order number is what
 * the list, the receipt and the statement all show.
 */
export function purchaseShippingDescription(po: {
  id: string;
  orderNumber?: string | null;
  invoiceNumber?: string | null;
}): string {
  const reference = po.orderNumber || po.invoiceNumber || po.id.slice(0, 8);
  return `مصاريف نقل فاتورة شراء #${reference}`;
}

/**
 * Make the treasury match the invoice shipping: one OUT payment of `shippingCost`
 * linked to the purchase order. Does nothing when the active payment already matches.
 * It never touches the supplier balance (the company pays the carrier, not the supplier).
 */
export async function syncPurchaseShipping(
  tx: PrismaTx,
  po: {
    id: string;
    companyId: string;
    status: string;
    orderDate: Date | string | null;
    invoiceNumber: string | null;
    orderNumber?: string | null;
    shippingCost: number;
    shippingTreasuryId: string | null;
  },
  actorId: string,
  overdraft?: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string },
): Promise<{ treasuryId: string | null; warnings: string[] }> {
  const warnings: string[] = [];
  const wanted = po.status === "CANCELLED" || po.status === "DRAFT" ? 0 : Number(po.shippingCost) || 0;

  const active = await tx.treasuryTransaction.findMany({
    where: { purchaseOrderId: po.id, voucherType: "PAYMENT", status: "POSTED", reversedTransactionId: null, supplierPaymentId: null },
    select: { id: true, amount: true, treasuryId: true },
  });
  const liveActive: typeof active = [];
  for (const row of active) {
    const reversed = await tx.treasuryTransaction.findUnique({ where: { reversedTransactionId: row.id }, select: { id: true } });
    if (!reversed) liveActive.push(row);
  }

  const treasuryId = po.shippingTreasuryId
    ? await validateTreasuryForCompany(tx, po.shippingTreasuryId, po.companyId)
    : wanted > 0
      ? (await ensureDefaultTreasury(tx, po.companyId)).id
      : null;

  if (
    wanted > 0 &&
    liveActive.length === 1 &&
    Math.abs(liveActive[0].amount - wanted) < 0.005 &&
    liveActive[0].treasuryId === treasuryId
  ) {
    return { treasuryId, warnings };
  }
  for (const row of liveActive) {
    await reverseTreasuryTransaction(tx, row.id, actorId, "تعديل مصاريف نقل فاتورة الشراء");
  }
  if (wanted <= 0 || !treasuryId) return { treasuryId, warnings };

  const posted = await postTreasuryTransaction(tx, {
    accounting: "skip",
    companyId: po.companyId,
    treasuryId,
    direction: "OUT",
    voucherType: "PAYMENT",
    amount: wanted,
    transactionDate: po.orderDate ? new Date(po.orderDate) : new Date(),
    description: purchaseShippingDescription(po),
    partyType: "OTHER",
    purchaseOrderId: po.id,
    createdBy: actorId,
    skipSideEffects: true,
    ...(overdraft || {}),
  });
  if (typeof posted?.balanceAfter === "number" && posted.balanceAfter < 0) {
    warnings.push("تنبيه: رصيد الخزينة أصبح بالسالب بعد صرف مصاريف نقل الفاتورة.");
  }
  return { treasuryId, warnings };
}
