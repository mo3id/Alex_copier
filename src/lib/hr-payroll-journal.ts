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
    /** Employee's insurance share: withheld from pay, owed to the authority. */
    totalEmployeeInsurance?: number;
    /** Company's insurance share: its own cost, also owed to the authority. */
    totalCompanyInsurance?: number;
    /** The social-insurance liability account, resolved by the caller. */
    insuranceAccountId?: string | null;
    /** What the accountant sees in the journal, e.g. «شهر 12/2026 — شركة ...». */
    label?: string;
  },
): Promise<void> {
  const gross = Math.round(Number(run.totalGross) * 100) / 100;
  if (!(gross > 0)) return;
  const recovered = Math.round((Number(run.totalAdvances ?? 0) + Number(run.totalLoanInstallments ?? 0)) * 100) / 100;
  const withheld = Math.round(Number(run.totalWithheld ?? 0) * 100) / 100;
  const employeeInsurance = Math.round(Number(run.totalEmployeeInsurance ?? 0) * 100) / 100;
  const companyInsurance = Math.round(Number(run.totalCompanyInsurance ?? 0) * 100) / 100;
  const insuranceTotal = Math.round((employeeInsurance + companyInsurance) * 100) / 100;
  // Net is what the employee is actually owed: gross less advances and loans
  // (already paid to them) less what they were penalised or docked, less their
  // own insurance share.
  const payable = Math.round((gross - recovered - withheld - employeeInsurance) * 100) / 100;

  // Resolved by what the account means, not by its number: one company numbers
  // its salaries-payable account 2101, another keeps 2101 for VAT.
  // Names are tried in order, one query each: an OR over all of them let the
  // store answer with whichever row it found first, so the same run could book
  // its accrual on 2101 «مستحقات العاملين» once and on 2002 «أجور مستحقة» the
  // next time — and the rebuild below then reversed and re-posted it.
  const pick = async (names: string[], codes: string[]) => {
    for (const name of names) {
      const named = await tx.account.findFirst({
        where: {
          companyId: run.companyId,
          isActive: true,
          OR: [{ name: { contains: name, mode: "insensitive" as const } }],
        },
        select: { id: true },
      });
      if (named) return named;
    }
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
    // «الرواتب الدائنة» أولاً: في دليل الشركة 2101 اسمه «مستحقات العاملين -
    // أجور مستحقة» و2002 «مستحقات العاملين / الرواتب الدائنة»، والاسمين فيهم
    // «مستحقات العاملين»، فمطابقة «أجور مستحقة» كانت بتختار 2101 بينما القفل
    // بيرحّل على 2002 — فالكشف الواحد كان بيطلّع قيدين على حسابين.
    pick(["الرواتب الدائنة", "أجور مستحقة", "مستحقات العاملين"], ["2002", "2101"]),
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
    insuranceTotal > 0 && !run.insuranceAccountId && "حساب التأمينات الاجتماعية",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new AccountingError(
      `مش هنقدر نرحّل كشف الرواتب لأن دليل حسابات الشركة ناقص (${missing.join("، ")}). ضيف الحسابات دي في دليل الحسابات وبعدها احسب الكشف تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }

  const lines = [
    // The company's insurance share is its own cost on top of the gross payroll,
    // and the employee's share comes out of what it owes them, so the two sides
    // stay equal: gross + company share = payable + recovered + withheld + both
    // shares.
    { accountId: expense!.id, debit: Math.round((gross + companyInsurance) * 100) / 100 },
    { accountId: liability!.id, credit: payable > 0 ? payable : Math.round((gross + companyInsurance - recovered - withheld - insuranceTotal) * 100) / 100 },
    ...(recovered > 0 && advances ? [{ accountId: advances.id, credit: recovered }] : []),
    ...(withheld > 0 && withheldAccount ? [{ accountId: withheldAccount.id, credit: withheld }] : []),
    ...(insuranceTotal > 0 && run.insuranceAccountId ? [{ accountId: run.insuranceAccountId, credit: insuranceTotal }] : []),
  ];

  // A run that is posted twice with the same numbers keeps the entry it already
  // has: approving a run, or any other pass over the same figures, used to
  // reverse the first accrual and post an identical one, so one payroll run
  // left three entries in the journal (the accrual, its reversal, and the same
  // accrual again) and an accountant reading it had to work out why.
  const existing = await tx.journalEntry.findMany({
    where: { companyId: run.companyId, referenceType: PAYROLL_JE_REF, referenceId: run.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, items: { select: { accountId: true, debit: true, credit: true } } },
  });
  const latest = existing[0];
  const sameEntry =
    existing.length === 1 &&
    latest &&
    latest.items.length === lines.length &&
    lines.every((line) =>
      latest.items.some(
        (item) =>
          item.accountId === line.accountId &&
          Math.round(Number(item.debit ?? 0) * 100) === Math.round((line.debit ?? 0) * 100) &&
          Math.round(Number(item.credit ?? 0) * 100) === Math.round((line.credit ?? 0) * 100),
      ),
    );
  if (sameEntry) {
    await tx.payrollRun.update({ where: { id: run.id }, data: { journalEntryId: latest.id } });
    return;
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
