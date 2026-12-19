import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";
import { auditEntryDeletion } from "@/lib/audit";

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
  },
): Promise<void> {
  const gross = Math.round(Number(run.totalGross) * 100) / 100;
  if (!(gross > 0)) return;
  const recovered = Math.round((Number(run.totalAdvances ?? 0) + Number(run.totalLoanInstallments ?? 0)) * 100) / 100;
  const payable = Math.round((gross - recovered) * 100) / 100;

  const [expense, liability, advances] = await Promise.all([
    tx.account.findFirst({ where: { companyId: run.companyId, code: "5101" }, select: { id: true } }),
    tx.account.findFirst({ where: { companyId: run.companyId, code: "2101" }, select: { id: true } }),
    tx.account.findFirst({ where: { companyId: run.companyId, code: "1300" }, select: { id: true } }),
  ]);
  const missing = [
    !expense && "5101 مصروف الرواتب",
    !liability && "2101 أجور مستحقة",
    recovered > 0 && !advances && "1300 سلف وعهد الموظفين",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new AccountingError(
      `مش هنقدر نرحّل كشف الرواتب لأن دليل حسابات الشركة ناقص (${missing.join("، ")}). ضيف الحسابات دي في دليل الحسابات وبعدها احسب الكشف تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }

  await tx.journalEntry.deleteMany({ where: { referenceType: PAYROLL_JE_REF, referenceId: run.id } });
  const lines = [
    { accountId: expense!.id, debit: gross },
    { accountId: liability!.id, credit: payable > 0 ? payable : gross },
    ...(recovered > 0 && advances ? [{ accountId: advances.id, credit: recovered }] : []),
  ];
  await postJournalEntry(tx, {
    companyId: run.companyId,
    date: run.date,
    description: `كشف رواتب — ${run.id}`,
    referenceType: PAYROLL_JE_REF,
    referenceId: run.id,
    lines,
  });
}

/** Deleting a payroll run removes its entry. */
export async function deletePayrollRunJournal(tx: PrismaTx, runId: string): Promise<void> {
  await auditEntryDeletion(tx, { referenceType: PAYROLL_JE_REF, referenceId: runId }, "حذف قيد كشف رواتب");
  await tx.journalEntry.deleteMany({ where: { referenceType: PAYROLL_JE_REF, referenceId: runId } });
}
