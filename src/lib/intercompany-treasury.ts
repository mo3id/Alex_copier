import { postTreasuryTransaction, reverseTreasuryTransaction, type PrismaTx } from "@/lib/treasury";

/** Treasury vouchers of an internal sale carry this prefix in their description. */
export const icTreasuryPrefix = (invoiceNumber: string) => `[IC] ${invoiceNumber}`;

/** Cash actually settled between the two companies for an internal sale. */
export function internalCashAmount(internalPaymentMethod: string, internalPaidAmount: number, internalTotal: number): number {
  const raw = internalPaymentMethod === "CASH" ? internalTotal : Math.min(Math.max(0, internalPaidAmount), internalTotal);
  return Math.round(raw * 100) / 100;
}

/**
 * Destination pays (PAYMENT voucher) and source receives (RECEIPT voucher) the
 * same amount. partyType OTHER so it is never counted as a customer collection.
 */
export async function postInterCompanyTreasury(
  tx: PrismaTx,
  input: { invoiceNumber: string; fromCompanyId: string; toCompanyId: string; amount: number; actorId: string; date?: Date },
) {
  if (!(input.amount > 0)) return;
  const prefix = icTreasuryPrefix(input.invoiceNumber);
  await postTreasuryTransaction(tx, {
    companyId: input.toCompanyId,
    direction: "OUT",
    voucherType: "PAYMENT",
    amount: input.amount,
    transactionDate: input.date,
    description: `${prefix} — دفع قيمة شراء داخلي`,
    partyType: "OTHER",
    createdBy: input.actorId,
    allowNegativeOverride: true,
  });
  await postTreasuryTransaction(tx, {
    companyId: input.fromCompanyId,
    direction: "IN",
    voucherType: "RECEIPT",
    amount: input.amount,
    transactionDate: input.date,
    description: `${prefix} — استلام قيمة بيع داخلي`,
    partyType: "OTHER",
    createdBy: input.actorId,
  });
}

/** Reverse every live voucher of this internal sale (both companies). */
export async function reverseInterCompanyTreasury(tx: PrismaTx, invoiceNumber: string, actorId: string) {
  const prefix = icTreasuryPrefix(invoiceNumber);
  const txs = await tx.treasuryTransaction.findMany({
    where: {
      description: { startsWith: prefix },
      isDeleted: false,
      status: "POSTED",
      reversedTransactionId: null,
    },
    select: { id: true },
  });
  if (txs.length === 0) return;
  const reversed = await tx.treasuryTransaction.findMany({
    where: { reversedTransactionId: { in: txs.map((t) => t.id) }, isDeleted: false },
    select: { reversedTransactionId: true },
  });
  const done = new Set(reversed.map((r) => r.reversedTransactionId));
  for (const t of txs) {
    if (done.has(t.id)) continue;
    await reverseTreasuryTransaction(tx, t.id, actorId, `عكس بيع داخلي ${invoiceNumber}`);
  }
}
