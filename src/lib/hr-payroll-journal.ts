import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";
import { auditEntryDeletion } from "@/lib/audit";
import { closeOutJournalEntries } from "@/lib/journal-reversal";

export const PAYROLL_JE_REF = "PAYROLL_RUN";

/**
 * A payroll run is salary expense for the month and a debt to the employees:
 *   Dr مصروف الرواتب (5101)  gross
 *     Cr أجور مستحقة (2101)  gross − what the run recovers from advances and loans
 *     Cr سلف وعهد الموظفين (1300)  the advances and loan instalments it deducts
 * The recovery lines are what keep it balanced and stop an advance being
 * counted twice — once when it was paid and again when it is deducted.
 */
export async function postPayrollRunJournal(
  tx: PrismaTx,
  run: {
    id: string;
    companyId: string;
    date: Date;
    totalGross: number;
    totalAdvances: number;
    totalLoanInstallments: number;
    /**
     * Deductions the employee loses but nobody is owed: penalties, absence and
     * lateness. They are not part of the liability, so they are credited to their
     * own account instead of inflating what the company owes its staff.
     */
    totalWithheld?: number;
    /** What the accountant sees in the journal, e.g. «شهر 12/2026 — شركة ...». */
    label?: string;
  },
): Promise<void> {
  const gross = Math.round(Number(run.totalGross) * 100) / 100;
  if (!(gross > 0)) return;
  const recovered = Math.round((Number(run.totalAdvances ?? 0) + Number(run.totalLoanInstallments ?? 0)) * 100) / 100;
  const withheld = Math.round(Number(run.totalWithheld ?? 0) * 100) / 100;
  // Net is what the employee is actually owed: gross less advances and loans
  // (already paid to them) less what they were penalised or docked.
  const payable = Math.round((gross - recovered - withheld) * 100) / 100;

  // Resolved by what the account means, not by its number: one company numbers
  // its salaries-payable account 2101, another keeps 2101 for VAT.
  const pick = async (names: string[], codes: string[]) => {
    const named = await tx.account.findFirst({
      where: {
        companyId: run.companyId,
        isActive: true,
        OR: names.map((name) => ({ name: { contains: name, mode: "insensitive" as const } })),
      },
      select: { id: true },
    });
    if (named) return named;
    for (const code of codes) {
      const byCode = await tx.account.findFirst({
        where: { companyId: run.companyId, code, isActive: true },
        select: { id: true },
      });
      if (byCode) return byCode;
    }
    return null;
  };

  const [expense, liability, advances, withheldAccount] = await Promise.all([
    pick(["مصروف الرواتب", "الرواتب والأجور"], ["5101"]),
    pick(["أجور مستحقة", "الرواتب الدائنة", "مستحقات العاملين"], ["2002", "2101"]),
    // One advance account, not two. The treasury voucher books an advance on
    // 1300 «سلف وعهد الموظفين» and the payroll deduction has to close that same
    // account; reading 1201 first left the advance sitting on 1300 and a
    // matching credit on 1201, so neither account ever reached zero.
    pick(["سلف وعهد الموظفين"], ["1300", "1201"]),
    pick(["جزاءات وخصومات العاملين", "جزاءات العاملين"], ["2005"]),
  ]);
  const missing = [
    !expense && "حساب مصروف الرواتب",
    !liability && "حساب أجور مستحقة",
    recovered > 0 && !advances && "حساب سلف وعهد الموظفين",
    withheld > 0 && !withheldAccount && "حساب جزاءات وخصومات العاملين",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new AccountingError(
      `مش هنقدر نرحّل كشف الرواتب لأن دليل حسابات الشركة ناقص (${missing.join("، ")}). ضيف الحسابات دي في دليل الحسابات وبعدها احسب الكشف تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }

  // A rebuild never deletes what the ledger already said. Locking a run after
  // the mapping or the numbers moved used to delete the approval entry and post
  // a new one in its place, so the same entry number showed 2101 + 2005 before
  // the lock and 2002 + a net expense after it, with nothing to explain the
  // change. The old entry is reversed with a written reason and the corrected
  // one is posted on top.
  const reversed = await closeOutJournalEntries(tx, {
    referenceTypes: [PAYROLL_JE_REF, "PAYROLL_RUN_REVERSAL"],
    referenceId: run.id,
    companyId: run.companyId,
    reason: `عكس قيد كشف رواتب ${run.label ?? run.id} — إعادة التصنيف`,
    reversalReferenceType: "PAYROLL_RUN_REVERSAL",
  });
  void reversed;

  const lines = [
    { accountId: expense!.id, debit: gross },
    { accountId: liability!.id, credit: payable > 0 ? payable : gross },
    ...(recovered > 0 && advances ? [{ accountId: advances.id, credit: recovered }] : []),
    ...(withheld > 0 && withheldAccount ? [{ accountId: withheldAccount.id, credit: withheld }] : []),
  ];
  const entryId = await postJournalEntry(tx, {
    companyId: run.companyId,
    date: run.date,
    description: `كشف رواتب — ${run.label ?? run.id}`,
    referenceType: PAYROLL_JE_REF,
    referenceId: run.id,
    lines,
  });
  // The run has to know its own entry: deleting or cancelling the run reads this
  // link, and a null link used to leave the expense in the books.
  await tx.payrollRun.update({
    where: { id: run.id },
    data: { journalEntryId: entryId },
  });
}

/** Deleting a payroll run removes its entry. */
export async function deletePayrollRunJournal(tx: PrismaTx, runId: string, companyId?: string): Promise<void> {
  // Same rule as everywhere else: the entry is closed out with a reversal that
  // carries the reason, never deleted.
  const closed = await closeOutJournalEntries(tx, {
    // The reversal is part of the net, so cancelling then deleting does not
    // reverse the same accrual twice and flip the expense into a credit.
    referenceTypes: [PAYROLL_JE_REF, "PAYROLL_RUN_REVERSAL"],
    referenceId: runId,
    companyId: companyId ?? "",
    reason: "عكس قيد كشف رواتب محذوف",
    reversalReferenceType: "PAYROLL_RUN_REVERSAL",
  });
  if (!closed) {
    await auditEntryDeletion(tx, { referenceType: PAYROLL_JE_REF, referenceId: runId }, "حذف قيد كشف رواتب");
  }
}
