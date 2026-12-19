import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";

/**
 * One voucher, one entry. The reference is the voucher id, so a retried or
 * edited voucher replaces its entry instead of stacking a second one.
 */
export const TREASURY_JE_REF = "TREASURY_TX";

const round2 = (n: number) => Math.round(n * 100) / 100;

export type VoucherForJournal = {
  id: string;
  voucherNumber: string;
  companyId: string;
  treasuryId: string;
  direction: "IN" | "OUT";
  voucherType: string;
  amount: number;
  description?: string | null;
  transactionDate: Date | string;
  partyType?: string | null;
  expenseCategoryId?: string | null;
  employeePaymentKind?: string | null;
  advanceId?: string | null;
  loanId?: string | null;
};

/**
 * Books a treasury voucher: cash against the account of whoever the money came
 * from or went to.
 *
 * Every movement of cash has to reach the ledger. Before this, a voucher typed
 * on the treasury screen moved the box and left the books untouched, so the
 * cash account and the box drifted apart with no entry to explain it.
 *
 * The account is never guessed. If the chart of accounts cannot supply it, the
 * voucher is refused with a message naming the account that is missing, the
 * same way payroll refuses, so the accountant adds it deliberately.
 */
export async function postTreasuryVoucherJournal(tx: PrismaTx, v: VoucherForJournal): Promise<void> {
  const amount = round2(Number(v.amount) || 0);
  if (amount <= 0) return;
  // A transfer moves cash between two boxes of the same company; it is booked
  // once, at the transfer, not per leg.
  if (v.voucherType === "TRANSFER") return;

  await tx.journalEntry.deleteMany({ where: { referenceType: TREASURY_JE_REF, referenceId: v.id } });

  const treasury = await tx.treasury.findUnique({
    where: { id: v.treasuryId },
    select: { accountId: true, name: true },
  });

  let cashAccountId = treasury?.accountId ?? null;
  if (!cashAccountId) {
    // Older treasuries were created before the link existed.
    const cash = await tx.account.findFirst({
      where: { companyId: v.companyId, code: "1001", isActive: true },
      select: { id: true },
    });
    cashAccountId = cash?.id ?? null;
  }
  if (!cashAccountId) {
    throw new AccountingError(
      `مش هنقدر نرحّل الإذن ${v.voucherNumber} لأن الخزينة «${treasury?.name ?? ""}» غير مربوطة بحساب في دليل الحسابات، ومافيش حساب صندوق (1001) للشركة. اربط الخزينة بحسابها من شاشة الخزائن ثم أعد المحاولة.`,
      "TREASURY_ACCOUNT_MISSING",
      409,
    );
  }

  const counterAccountId = await resolveCounterAccount(tx, v);

  // Money in: cash is debited and the source is credited. Money out: the
  // destination is debited and cash is credited.
  const cashIsDebit = v.direction === "IN";
  const lines = cashIsDebit
    ? [
        { accountId: cashAccountId, debit: amount, credit: 0 },
        { accountId: counterAccountId, debit: 0, credit: amount },
      ]
    : [
        { accountId: counterAccountId, debit: amount, credit: 0 },
        { accountId: cashAccountId, debit: 0, credit: amount },
      ];

  await postJournalEntry(tx, {
    companyId: v.companyId,
    date: new Date(v.transactionDate),
    description: `${v.voucherNumber} — ${v.description?.trim() || "حركة خزينة"}`,
    referenceType: TREASURY_JE_REF,
    referenceId: v.id,
    lines,
  });
}

async function resolveCounterAccount(tx: PrismaTx, v: VoucherForJournal): Promise<string> {
  const byCode = async (codes: string[], label: string): Promise<string> => {
    for (const code of codes) {
      const account = await tx.account.findFirst({
        where: { companyId: v.companyId, code, isActive: true },
        select: { id: true },
      });
      if (account) return account.id;
    }
    throw new AccountingError(
      `مش هنقدر نرحّل الإذن ${v.voucherNumber} لأن دليل حسابات الشركة ناقص (${label}). ضيف الحساب من دليل الحسابات وبعدها سجّل الإذن تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  };

  const party = v.partyType ?? "OTHER";
  switch (party) {
    case "CUSTOMER":
    case "SETTLEMENT":
      return byCode(["1100"], "حساب العملاء / المدينون");
    case "SUPPLIER":
      return byCode(["2001"], "حساب الموردين / الدائنون");
    case "EXPENSE": {
      // The category's own account first; the general administrative expense
      // account only while the accountant has not mapped the category.
      if (v.expenseCategoryId) {
        const category = await tx.expenseCategory.findUnique({
          where: { id: v.expenseCategoryId },
          select: { accountId: true },
        });
        if (category?.accountId) return category.accountId;
      }
      return byCode(["5002"], "حساب مصاريف إدارية (أو ربط تصنيف المصروف بحسابه)");
    }
    case "EMPLOYEE": {
      if (v.employeePaymentKind === "LOAN" || v.loanId) return byCode(["1300", "1201"], "حساب قروض / سلف الموظفين");
      if (v.employeePaymentKind === "ADVANCE" || v.advanceId) return byCode(["1201", "1300"], "حساب سلف الموظفين");
      return byCode(["2002"], "حساب مستحقات العاملين / الرواتب الدائنة");
    }
    case "INVESTOR":
      return byCode(["2100"], "حساب مستحق للمستثمرين");
    case "MAINTENANCE_CONTRACT":
    case "RENTAL":
    case "WORKSHOP":
      // Both are company revenue. The chart has no dedicated contract or
      // workshop revenue account, so they land on sales revenue until one is
      // added; a dedicated account is the better long-term home.
      return byCode(["4001"], "حساب إيرادات المبيعات (أو حساب إيراد تعاقدي مخصص)");
    case "ENGINEER":
      // A payment to an engineer is bought-in service cost.
      return byCode(["5002"], "حساب مصاريف إدارية (أو حساب مصروف مقاولين)");
    case "OTHER":
    default:
      return byCode(["1900"], "حساب معلق");
  }
}
