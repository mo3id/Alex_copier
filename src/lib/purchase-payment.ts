import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  recomputePurchaseOrderPaid,
  reverseTreasuryTransaction,
  validateTreasuryForCompany,
  type PrismaTx,
} from "@/lib/treasury";

export interface PurchasePaymentPo {
  id: string;
  supplierId: string;
  companyId: string;
  orderDate: Date | string | null;
  invoiceNumber: string | null;
  orderNumber?: string | null;
  total: number;
  paymentMethod: string;
  paidAmount: number;
  status: string;
  paymentTreasuryId: string | null;
}

async function activePaymentTxs(tx: PrismaTx, purchaseOrderId: string) {
  const rows = await tx.treasuryTransaction.findMany({
    where: { purchaseOrderId, voucherType: "PAYMENT", status: "POSTED", reversedTransactionId: null },
    select: { id: true, amount: true, treasuryId: true, supplierPaymentId: true },
  });
  const live: typeof rows = [];
  for (const row of rows) {
    if (!row.supplierPaymentId) continue; // shipping vouchers are handled by purchase-shipping
    const reversed = await tx.treasuryTransaction.findUnique({ where: { reversedTransactionId: row.id }, select: { id: true } });
    if (!reversed) live.push(row);
  }
  return live;
}

/** Reverse the treasury payment of an invoice (used when the invoice is deleted). */
export async function reversePurchasePayment(tx: PrismaTx, purchaseOrderId: string, actorId: string, reason: string) {
  for (const row of await activePaymentTxs(tx, purchaseOrderId)) {
    await reverseTreasuryTransaction(tx, row.id, actorId, reason);
  }
}

/**
 * Keep the supplier payment of a purchase invoice and its treasury movement in step.
 * New payments are real treasury OUT vouchers (party = supplier). Payments recorded
 * before this feature (SupplierPayment with no treasury) keep their old behaviour so
 * editing an old invoice never creates a surprise treasury movement.
 * Returns the treasury used and any non-blocking warnings.
 */
export async function syncPurchasePayment(
  tx: PrismaTx,
  po: PurchasePaymentPo,
  actorId: string,
  overdraft?: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string },
): Promise<{ treasuryId: string | null; warnings: string[] }> {
  const warnings: string[] = [];
  const active = po.status !== "CANCELLED" && po.status !== "DRAFT";
  const wanted = active ? Math.max(0, Math.min(Number(po.paidAmount) || 0, Number(po.total) || 0)) : 0;
  const shortId = po.id.slice(0, 8);
  // Human document number: the sequential PO number, else the supplier invoice number, else the short id.
  const poRef = po.orderNumber || po.invoiceNumber || `PO-${shortId.toUpperCase()}`;
  const spData = {
    supplierId: po.supplierId,
    companyId: po.companyId || null,
    purchaseOrderId: po.id,
    amount: wanted,
    paymentDate: po.orderDate ? new Date(po.orderDate) : new Date(),
    paymentMethod: po.paymentMethod === "CASH" ? "كاش" : "دفعة مع فاتورة شراء",
    docNumber: po.orderNumber || `PO-${shortId}`,
    notes: po.paymentMethod === "CASH" ? `سداد نقدي مع فاتورة شراء ${poRef}` : `دفعة مع فاتورة شراء ${poRef}`,
  };

  const existingSp = await tx.supplierPayment.findUnique({ where: { purchaseOrderId: po.id } }).catch(() => null);
  const live = await activePaymentTxs(tx, po.id);

  // Legacy payment (no treasury movement): keep the old behaviour unless the user
  // explicitly picks a treasury, which converts it into a real movement.
  if (existingSp && !existingSp.treasuryId && !po.paymentTreasuryId && live.length === 0) {
    if (wanted <= 0) await tx.supplierPayment.delete({ where: { id: existingSp.id } });
    else await tx.supplierPayment.update({ where: { id: existingSp.id }, data: spData });
    await recomputePurchaseOrderPaid(tx, po.id);
    return { treasuryId: null, warnings };
  }

  const treasuryId = wanted > 0
    ? po.paymentTreasuryId
      ? await validateTreasuryForCompany(tx, po.paymentTreasuryId, po.companyId)
      : (await ensureDefaultTreasury(tx, po.companyId)).id
    : null;

  if (wanted > 0 && live.length === 1 && Math.abs(live[0].amount - wanted) < 0.005 && live[0].treasuryId === treasuryId) {
    return { treasuryId, warnings };
  }

  for (const row of live) {
    await reverseTreasuryTransaction(tx, row.id, actorId, "تعديل دفعة فاتورة الشراء");
  }
  await tx.supplierPayment.deleteMany({ where: { purchaseOrderId: po.id } });
  if (wanted <= 0 || !treasuryId) {
    // Reversing the last payment leaves the order with no payments behind its
    // paid figure; the reversal recomputed it mid-flight, so settle it here.
    await recomputePurchaseOrderPaid(tx, po.id);
    return { treasuryId, warnings };
  }

  const sp = await tx.supplierPayment.create({ data: { ...spData, treasuryId } });
  const posted = await postTreasuryTransaction(tx, {
    accounting: "skip",
    companyId: po.companyId,
    treasuryId,
    direction: "OUT",
    voucherType: "PAYMENT",
    amount: wanted,
    transactionDate: spData.paymentDate,
    description: `دفعة فاتورة شراء ${poRef}`,
    partyType: "SUPPLIER",
    supplierId: po.supplierId,
    supplierPaymentId: sp.id,
    purchaseOrderId: po.id,
    createdBy: actorId,
    skipSideEffects: true,
    ...(overdraft || {}),
  });
  if (typeof posted?.balanceAfter === "number" && posted.balanceAfter < 0) {
    warnings.push("تنبيه: رصيد الخزينة أصبح بالسالب بعد دفعة الفاتورة.");
  }
  // The paid figure is the sum of the order's payments. Reversing the old
  // voucher already recomputed it (to zero, while no payment existed), so the
  // order is brought back in line with the payment just posted. Without this a
  // cash order stayed PENDING while the treasury had already paid it.
  await recomputePurchaseOrderPaid(tx, po.id);
  return { treasuryId, warnings };
}
