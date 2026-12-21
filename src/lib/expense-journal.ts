import type { PrismaTx } from "@/lib/treasury";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { AccountingError } from "@/lib/accounting/journal";
import { round2 } from "@/lib/purchase-pricing";

export const EXPENSE_JE_REF = "EXPENSE_VOUCHER";

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

/**
 * Close out the entry of an expense voucher — never delete it.
 *
 * An entry is a fact that happened: the voucher was posted. Editing, reversing
 * or deleting the voucher puts a reversal entry beside it carrying the reason,
 * and the original stays in the ledger. Returns true when a reversal was
 * posted, which tells the caller not to post a mirror entry of its own.
 */
export async function deleteExpenseJournal(
  tx: PrismaTx,
  voucherId: string,
  companyId = "",
  reason = "عكس قيد سند مصروف",
): Promise<boolean> {
  return closeOutJournalEntries(tx as never, {
    referenceTypes: [EXPENSE_JE_REF],
    referenceId: voucherId,
    companyId,
    reason,
    reversalReferenceType: "EXPENSE_VOUCHER_REVERSAL",
  });
}

/**
 * One balanced entry per operating-expense voucher:
 *   Dr 5002 مصاريف إدارية   (the expense type goes in the description)
 *     Cr 1001 الصندوق
 *
 * Before this an expense voucher moved the treasury balance and posted nothing,
 * so the trial balance never saw the expense. A missing account refuses the
 * voucher instead of saving it silently.
 */
export async function syncExpenseJournal(
  tx: PrismaTx,
  input: { companyId: string; voucherId: string; date: Date | string; amount: number; description: string; cashAccountId?: string | null },
): Promise<void> {
  await deleteExpenseJournal(tx, input.voucherId, input.companyId, input.description ? `تعديل سند مصروف: ${input.description}` : "تعديل سند مصروف");
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) return;

  // The cash side is the account of the box that actually paid. Reading 1001
  // for every expense booked a bank payment against الصندوق, so the box and the
  // cash account disagreed by the amount of every bank-paid expense.
  const [expense, cash] = await Promise.all([
    tx.account.findFirst({ where: { companyId: input.companyId, code: "5002", isActive: true }, select: { id: true } }),
    input.cashAccountId
      ? tx.account.findFirst({ where: { id: input.cashAccountId, companyId: input.companyId, isActive: true }, select: { id: true } })
      : tx.account.findFirst({ where: { companyId: input.companyId, code: "1001", isActive: true }, select: { id: true } }),
  ]);
  if (!expense || !cash) {
    const missing = [!expense && "5002 مصاريف إدارية", !cash && "1001 الصندوق"].filter(Boolean).join("، ");
    throw new AccountingError(
      `مش هنقدر نسجّل المصروف لأن دليل حسابات الشركة ناقص (${missing}). ضيف الحساب الناقص من دليل الحسابات، وبعدها سجّل السند تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }

  await tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      entryNumber: `JE-EXP-${suffix()}`,
      date: input.date ? new Date(input.date) : new Date(),
      description: input.description,
      referenceType: EXPENSE_JE_REF,
      referenceId: input.voucherId,
      isVerified: true,
      items: {
        create: [
          { accountId: expense.id, debit: amount, credit: 0 },
          { accountId: cash.id, debit: 0, credit: amount },
        ],
      },
    },
  });
}
