import {
  TreasuryError,
  ensureDefaultTreasury,
  postTreasuryTransaction,
  reverseTreasuryTransaction,
  validateTreasuryForCompany,
  type PrismaTx,
} from "@/lib/treasury";
import { formatNumberAr } from "@/lib/format-number";

/** Treasury vouchers of an internal sale carry this prefix in their description. */
export const icTreasuryPrefix = (invoiceNumber: string) => `[IC] ${invoiceNumber}`;

/**
 * Prefix up to the separator after the invoice number. Matching on the bare
 * invoice number would let `IC-1` also match vouchers of `IC-10`.
 */
export const icTreasuryMatch = (invoiceNumber: string) => `${icTreasuryPrefix(invoiceNumber)} —`;

/** Cash actually settled between the two companies for an internal sale. */
export function internalCashAmount(internalPaymentMethod: string, internalPaidAmount: number, internalTotal: number): number {
  const raw = internalPaymentMethod === "CASH" ? internalTotal : Math.min(Math.max(0, internalPaidAmount), internalTotal);
  return Math.round(raw * 100) / 100;
}

async function resolveTreasury(tx: PrismaTx, requestedId: string | null | undefined, companyId: string) {
  const validated = requestedId
    ? await validateTreasuryForCompany(tx, requestedId, companyId)
    : null;
  if (validated) return validated;
  return (await ensureDefaultTreasury(tx, companyId)).id;
}

/**
 * Destination pays (PAYMENT voucher) and source receives (RECEIPT voucher) the
 * same amount. partyType OTHER so it is never counted as a customer collection.
 *
 * The destination treasury is checked explicitly before posting: even a
 * treasury configured to allow negatives must not be drained silently by an
 * internal sale, so the caller has to confirm the resulting negative balance.
 */
export async function postInterCompanyTreasury(
  tx: PrismaTx,
  input: {
    invoiceNumber: string;
    fromCompanyId: string;
    toCompanyId: string;
    amount: number;
    actorId: string;
    date?: Date;
    fromTreasuryId?: string | null;
    toTreasuryId?: string | null;
    confirmNegativeTreasury?: boolean;
  },
) {
  if (!(input.amount > 0)) return;
  const prefix = icTreasuryPrefix(input.invoiceNumber);
  const toTreasuryId = await resolveTreasury(tx, input.toTreasuryId, input.toCompanyId);
  const fromTreasuryId = await resolveTreasury(tx, input.fromTreasuryId, input.fromCompanyId);

  const payingTreasury = await tx.treasury.findUnique({
    where: { id: toTreasuryId },
    select: { id: true, name: true, currentBalance: true },
  });
  if (!payingTreasury) {
    throw new TreasuryError("الخزينة المختارة غير موجودة", "TREASURY_NOT_FOUND", 404);
  }
  if (payingTreasury.currentBalance < input.amount && !input.confirmNegativeTreasury) {
    const fmt = (n: number) =>
      `${formatNumberAr(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
    const balance = fmt(payingTreasury.currentBalance);
    const amount = fmt(input.amount);
    throw new TreasuryError(
      `رصيد خزينة «${payingTreasury.name}» هو ${balance} ولا يكفي لدفع ${amount}. ` +
        "لو أكدت، سيصبح رصيد الخزينة سالباً. اختر خزينة أخرى أو أكّد المتابعة.",
      "INTERCOMPANY_TREASURY_INSUFFICIENT",
      409,
    );
  }

  await postTreasuryTransaction(tx, {
    companyId: input.toCompanyId,
    treasuryId: toTreasuryId,
    direction: "OUT",
    voucherType: "PAYMENT",
    amount: input.amount,
    transactionDate: input.date,
    description: `${prefix} — دفع قيمة شراء داخلي`,
    partyType: "OTHER",
    createdBy: input.actorId,
    allowNegativeOverride: input.confirmNegativeTreasury === true,
  });
  await postTreasuryTransaction(tx, {
    companyId: input.fromCompanyId,
    treasuryId: fromTreasuryId,
    direction: "IN",
    voucherType: "RECEIPT",
    amount: input.amount,
    transactionDate: input.date,
    description: `${prefix} — استلام قيمة بيع داخلي`,
    partyType: "OTHER",
    createdBy: input.actorId,
  });
}

/**
 * The customer's cash on an internal sale lands in the destination company's
 * treasury.
 *
 * The destination's entry debits cash for what the customer paid, so the box has
 * to receive the same amount. Without this the company's books sat above its
 * treasury by the cash of every internal sale, with no voucher to explain it.
 * The entry is already posted by the sale, so the voucher posts no second one.
 */
export async function postInterCompanyCustomerCash(
  tx: PrismaTx,
  input: {
    invoiceNumber: string;
    toCompanyId: string;
    customerId: string;
    amount: number;
    actorId: string;
    date?: Date;
    treasuryId?: string | null;
  },
) {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return;
  const treasuryId = await resolveTreasury(tx, input.treasuryId, input.toCompanyId);
  await postTreasuryTransaction(tx, {
    companyId: input.toCompanyId,
    treasuryId,
    direction: "IN",
    voucherType: "RECEIPT",
    amount,
    transactionDate: input.date,
    description: `${icTreasuryPrefix(input.invoiceNumber)} — تحصيل نقدي من العميل مع فاتورة البيع الداخلي`,
    partyType: "CUSTOMER",
    customerId: input.customerId,
    createdBy: input.actorId,
    skipSideEffects: true,
    accounting: "skip",
  });
}

/** Reverse every live voucher of this internal sale (both companies). */
export async function reverseInterCompanyTreasury(
  tx: PrismaTx,
  invoiceNumber: string,
  actorId: string,
  // The invoice's own delete/edit closes out the invoice entry (cash leg
  // included) in the same transaction, so the voucher reversal must not post a
  // mirror entry of its own. Without this a cash collection on an internal sale
  // refused to reverse at all, which made deleting that sale impossible.
  options: { skipOwnEntry?: boolean } = {},
) {
  const prefix = icTreasuryMatch(invoiceNumber);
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
    await reverseTreasuryTransaction(tx, t.id, actorId, `عكس بيع داخلي ${invoiceNumber}`, options);
  }
}
