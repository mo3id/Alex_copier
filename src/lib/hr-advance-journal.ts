import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";

export const EMPLOYEE_ADVANCE_JE_REF = "EMPLOYEE_ADVANCE";
export const EMPLOYEE_ADVANCE_ACCOUNT_CODE = "1300";

/**
 * An employee advance is cash out of the treasury and a claim on the employee,
 * so it posts Dr سلف وعهد الموظفين (1300) / Cr الصندوق (1001). Without it the
 * advance moved the treasury and left nothing in the ledger.
 */
export async function postEmployeeAdvanceJournal(
  tx: PrismaTx,
  input: { companyId: string; advanceId: string; amount: number; date: Date; employeeName?: string; description?: string },
): Promise<void> {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!(amount > 0)) return;
  const [advanceAccount, cashAccount] = await Promise.all([
    tx.account.findFirst({ where: { companyId: input.companyId, code: EMPLOYEE_ADVANCE_ACCOUNT_CODE }, select: { id: true } }),
    tx.account.findFirst({ where: { companyId: input.companyId, code: "1001" }, select: { id: true } }),
  ]);
  if (!advanceAccount || !cashAccount) {
    throw new AccountingError(
      `مش هنقدر نسجل السلفة في الدفاتر لأن دليل الحسابات ناقص (${!advanceAccount ? "1300 سلف وعهد الموظفين" : "1001 الصندوق"}). افتح دليل الحسابات وأضف الحساب، وبعدها سجّل السلفة تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }
  await tx.journalEntry.deleteMany({
    where: { referenceType: EMPLOYEE_ADVANCE_JE_REF, referenceId: input.advanceId },
  });
  await postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.date,
    description: `سلفة موظف${input.employeeName ? ` — ${input.employeeName}` : ""}${input.description ? ` — ${input.description}` : ""}`,
    referenceType: EMPLOYEE_ADVANCE_JE_REF,
    referenceId: input.advanceId,
    lines: [
      { accountId: advanceAccount.id, debit: amount },
      { accountId: cashAccount.id, credit: amount },
    ],
  });
}

/** Removing or reversing an advance removes its entry with it. */
export async function deleteEmployeeAdvanceJournal(tx: PrismaTx, advanceId: string): Promise<void> {
  await tx.journalEntry.deleteMany({
    where: { referenceType: EMPLOYEE_ADVANCE_JE_REF, referenceId: advanceId },
  });
}
