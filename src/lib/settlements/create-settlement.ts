import { recordAudit } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-number";
import { postTreasuryTransaction, ensureDefaultTreasury, type PrismaTx } from "@/lib/treasury";
import { postJournalEntry, AccountingError, resolveAccountId } from "@/lib/accounting/journal";
import { round2, type SettlementDifferenceResolution } from "@/lib/settlements/amount-check";

/**
 * Creating a settlement, in one place.
 *
 * The route that saves it and the preview that shows what it will do both call
 * this, so the window cannot promise a treasury movement, a customer balance or
 * an entry that the save does not make. The caller owns the transaction: the save
 * commits it, the preview rolls it back.
 */
export type CreateSettlementInput = {
  companyId: string;
  clientRequestId?: string | null;
  customerId?: string | null;
  engineerId?: string | null;
  amount: number;
  paymentMethod: "CASH" | "CREDIT";
  reason: string;
  direction: "ADDITION" | "SUBTRACTION";
  collectedBy: string;
  verifiedBy: string;
  treasuryId?: string | null;
  settlementDate?: string | Date | null;
  /**
   * What happens to the difference between the amount entered and the figure the
   * system computed: it stays on the account as credit, or it goes back as cash.
   * Only the over-collected case has a cash refund to post.
   */
  differenceResolution?: SettlementDifferenceResolution | null;
  /** `actual - expected`, as the check computed it. Zero when they matched. */
  difference?: number;
  /** The overdraft confirmation, when the box cannot cover the collection. */
  overdraft?: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string; allowNegativeOverride?: boolean };
};

export async function createSettlementInTx(tx: PrismaTx, input: CreateSettlementInput) {
  const { companyId, amount, direction } = input;
  const settlementDate = input.settlementDate ? new Date(input.settlementDate) : new Date();

  const settlementNumber = await nextDocumentNumber(tx, "SETTLEMENT");
  const created = await tx.settlement.create({
    data: {
      companyId,
      clientRequestId: input.clientRequestId ?? null,
      customerId: input.customerId || null,
      engineerId: input.engineerId || null,
      amount,
      paymentMethod: input.paymentMethod,
      reason: input.reason,
      direction,
      status: "VERIFIED",
      collectedBy: input.collectedBy,
      verifiedBy: input.verifiedBy,
      settlementNumber,
    },
    include: { company: true, customer: true, engineer: true, collector: true },
  });

  const treasuryId = input.treasuryId ? input.treasuryId : (await ensureDefaultTreasury(tx, companyId)).id;

  await postTreasuryTransaction(tx, {
    accounting: "skip",
    companyId,
    treasuryId,
    direction: direction === "SUBTRACTION" ? "OUT" : "IN",
    voucherType: direction === "SUBTRACTION" ? "PAYMENT" : "RECEIPT",
    amount,
    transactionDate: settlementDate,
    description: `تسوية ${settlementNumber} — ${input.reason}`,
    partyType: "SETTLEMENT",
    settlementId: created.id,
    createdBy: input.verifiedBy,
    skipSideEffects: true,
    ...(input.overdraft ?? {}),
  });

  // Dr فروق التسويات النقدية / Cr الصندوق when money is short, the other way
  // round when it is over.
  const [differenceAccount, cashAccount] = await Promise.all([
    tx.account.findFirst({ where: { companyId, code: "5900" }, select: { id: true } }),
    tx.account.findFirst({ where: { companyId, code: "1001" }, select: { id: true } }),
  ]);
  if (!differenceAccount || !cashAccount) {
    throw new AccountingError(
      `مش هنقدر نسجل التسوية في الدفاتر لأن دليل الحسابات ناقص (${!differenceAccount ? "5900 فروق التسويات النقدية" : "1001 الصندوق"}). ضيف الحساب وبعدها سجّل التسوية تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }
  const short = direction === "SUBTRACTION";
  // Money collected from a named customer settles their receivable, so the entry
  // credits the receivable, not the cash-difference account.
  const receivableId = created.customerId
    ? await resolveAccountId(tx as never, companyId, "CUSTOMER_RECEIVABLE")
    : null;
  const counterAccountId = receivableId ?? differenceAccount.id;
  await postJournalEntry(tx, {
    companyId,
    date: settlementDate,
    description: `تسوية نقدية ${settlementNumber} — ${input.reason}`,
    referenceType: "SETTLEMENT",
    referenceId: created.id,
    lines: short
      ? [
          { accountId: counterAccountId, debit: amount },
          { accountId: cashAccount.id, credit: amount },
        ]
      : [
          { accountId: cashAccount.id, debit: amount },
          { accountId: counterAccountId, credit: amount },
        ],
  });

  // A settlement created here is verified on the spot, so the customer side moves
  // with it — the same way it does when an «أولي» settlement is verified later.
  if (created.customerId) {
    const effect = direction === "SUBTRACTION" ? amount : -amount;
    await tx.customer.update({
      where: { id: created.customerId },
      data: { remainingDebt: { increment: effect } },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: created.customerId, companyId } },
      update: { balance: { increment: effect } },
      create: { customerId: created.customerId, companyId, balance: effect },
    });
  }

  // Over-collected and the person chose cash: give the excess back out of the
  // same treasury, so the party's account ends where the system said it should.
  const difference = round2(input.difference ?? 0);
  if (input.differenceResolution === "CASH_REFUND" && difference > 0) {
    await postTreasuryTransaction(tx, {
      accounting: "skip",
      companyId,
      treasuryId,
      direction: "OUT",
      voucherType: "PAYMENT",
      amount: difference,
      transactionDate: settlementDate,
      description: `رد فرق تسوية ${settlementNumber} — ${input.reason}`,
      partyType: "SETTLEMENT",
      createdBy: input.verifiedBy,
      skipSideEffects: true,
    });
    await postJournalEntry(tx, {
      companyId,
      date: settlementDate,
      description: `رد فرق تسوية نقدية ${settlementNumber} — ${input.reason}`,
      referenceType: "SETTLEMENT",
      referenceId: created.id,
      lines: [
        { accountId: counterAccountId, debit: difference },
        { accountId: cashAccount.id, credit: difference },
      ],
    });
    if (created.customerId) {
      await tx.customer.update({
        where: { id: created.customerId },
        data: { remainingDebt: { increment: difference } },
      });
      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: created.customerId, companyId } },
        update: { balance: { increment: difference } },
        create: { customerId: created.customerId, companyId, balance: difference },
      });
    }
  }

  const after = await tx.settlement.update({
    where: { id: created.id },
    data: { treasuryId },
    include: { company: true, customer: true, engineer: true, collector: true },
  });

  await recordAudit(tx, { entity: "Settlement", entityId: created.id, action: "CREATE", after });

  return after;
}
