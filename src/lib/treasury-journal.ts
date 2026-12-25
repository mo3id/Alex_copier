import { postJournalEntry, AccountingError, resolveAccountId } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";
import { closeOutJournalEntries } from "@/lib/journal-reversal";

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
  customerId?: string | null;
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
export async function postTreasuryVoucherJournal(
  tx: PrismaTx,
  v: VoucherForJournal,
  options: {
    keepExistingEntries?: boolean;
    /**
     * What the customer owed before this receipt was applied. The caller reads
     * the debt before it moves it; without this the journal read the balance
     * after the payment, so every collection of a real invoice looked like an
     * overpayment and was booked to 2102 instead of closing 1100.
     */
    receivableBefore?: number;
  } = {},
): Promise<void> {
  const amount = round2(Number(v.amount) || 0);
  if (amount <= 0) return;
  // A transfer moves cash between two boxes of the same company; it is booked
  // once, at the transfer, not per leg.
  if (v.voucherType === "TRANSFER") return;

  if (!options.keepExistingEntries) {
    // An edit closes out what the voucher already posted instead of erasing it.
    await closeOutJournalEntries(tx as never, {
      referenceTypes: [TREASURY_JE_REF],
      referenceId: v.id,
      companyId: (v as { companyId?: string | null }).companyId ?? "",
      reason: `تعديل سند ${v.voucherNumber ?? ""}`.trim(),
      reversalReferenceType: "TREASURY_TX_REVERSAL",
    });
  }

  const treasury = await tx.treasury.findUnique({
    where: { id: v.treasuryId },
    select: { accountId: true, name: true },
  });

  let cashAccountId = treasury?.accountId ?? null;
  if (!cashAccountId) {
    // Older treasuries were created before the link existed, and the mapping
    // screen let a box stay unlinked. The fallback stays: refusing here would
    // stop a receipt on a box nobody has linked yet, and the company's own 1001
    // is the account that money belongs to anyway. What changed is the screen:
    // it says the fallback happens instead of promising a refusal.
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
  let lines = cashIsDebit
    ? [
        { accountId: cashAccountId, debit: amount, credit: 0 },
        { accountId: counterAccountId, debit: 0, credit: amount },
      ]
    : [
        { accountId: counterAccountId, debit: amount, credit: 0 },
        { accountId: cashAccountId, debit: 0, credit: amount },
      ];

  // A customer who pays more than they owe is not a negative receivable: the
  // excess is money we owe them, and it belongs on advances from customers.
  if (cashIsDebit && (v.partyType ?? "") === "CUSTOMER" && v.customerId) {
    const customer = await tx.customer.findUnique({
      where: { id: v.customerId },
      select: { remainingDebt: true },
    });
    const owed = Math.max(
      0,
      round2(
        options.receivableBefore !== undefined
          ? Number(options.receivableBefore)
          : Number(customer?.remainingDebt ?? 0),
      ),
    );
    const excess = round2(amount - owed);
    if (customer && excess > 0.005) {
      const advancesId = await ensureCustomerAdvanceAccount(tx, v.companyId);
      lines = [
        { accountId: cashAccountId, debit: amount, credit: 0 },
        ...(owed > 0 ? [{ accountId: counterAccountId, debit: 0, credit: owed }] : []),
        { accountId: advancesId, debit: 0, credit: excess },
      ];
    }
  }

  await postJournalEntry(tx, {
    companyId: v.companyId,
    date: new Date(v.transactionDate),
    description: `${v.voucherNumber} — ${v.description?.trim() || "حركة خزينة"}`,
    referenceType: TREASURY_JE_REF,
    referenceId: v.id,
    lines,
  });
}


/**
 * The account a customer's overpayment sits on, created on first use.
 *
 * A company whose chart predates this has no advances account, and refusing the
 * receipt would leave the accountant unable to record money that was really
 * taken. The code is matched by name first: in the live charts 2102 is customer
 * advances, but a number alone is not proof of what an account means.
 */
async function ensureCustomerAdvanceAccount(tx: PrismaTx, companyId: string): Promise<string> {
  const named = await tx.account.findFirst({
    where: { companyId, isActive: true, name: { contains: "دفعات مقدمة من عملاء", mode: "insensitive" } },
    select: { id: true },
  });
  if (named) return named.id;

  const byCode = await tx.account.findFirst({
    where: { companyId, code: "2102", isActive: true },
    select: { id: true, name: true },
  });
  if (byCode && /دفعات|مقدم/.test(byCode.name ?? "")) return byCode.id;

  const created = await tx.account.create({
    data: {
      companyId,
      code: "2102",
      name: "دفعات مقدمة من عملاء",
      accountType: "LIABILITY",
      isActive: true,
    },
    select: { id: true },
  });
  return created.id;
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
      // «سلف وعهد الموظفين» is the account the HR advance journal uses; the
      // voucher has to land on the same one so the two can never double up.
      if (v.employeePaymentKind === "ADVANCE" || v.advanceId) return byCode(["1300", "1201"], "حساب سلف وعهد الموظفين");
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
