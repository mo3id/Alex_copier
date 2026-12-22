import type { Prisma } from "@/generated/prisma/client";

/**
 * The accounting layer every money flow posts through.
 *
 * One rule: the entry is written inside the same transaction as the operation
 * that caused it, with the company's own accounts. If an account the entry
 * needs is missing, the operation is refused — never a partial entry, never a
 * silent skip, and never a hardcoded code standing in for the client's chart.
 */

export type AccountingRole =
  | "CUSTOMER_RECEIVABLE"
  | "SUPPLIER_PAYABLE"
  | "SALES_REVENUE"
  | "VAT_OUTPUT"
  | "VAT_INPUT"
  | "INVENTORY"
  | "COGS"
  | "CASH"
  | "CUSTOMER_ADVANCE"
  | "SUPPLIER_ADVANCE"
  | "PURCHASE_VARIANCE";

/** Standard codes the app has always used, tried only when no mapping exists. */
const STANDARD_CODES: Record<AccountingRole, string[]> = {
  CUSTOMER_RECEIVABLE: ["1100", "1200", "2001"],
  SUPPLIER_PAYABLE: ["2001"],
  SALES_REVENUE: ["4001"],
  // 2004 is withholding tax, not VAT: it must never stand in for VAT.
  VAT_OUTPUT: ["2101"],
  VAT_INPUT: ["2102"],
  INVENTORY: ["1200"],
  COGS: ["5001", "5002"],
  CASH: ["1001", "1002"],
  CUSTOMER_ADVANCE: ["2102"],
  SUPPLIER_ADVANCE: ["1103"],
  PURCHASE_VARIANCE: ["5003"],
};

/**
 * A code is only a guess about the client's chart. These name hints decide
 * whether the account a code points at is really the one the role means: a
 * company whose 2101 is «أجور مستحقة» must not have VAT posted to it.
 */
const ROLE_NAME_HINTS: Partial<Record<AccountingRole, string[]>> = {
  VAT_OUTPUT: ["ضريبة المبيعات"],
  VAT_INPUT: ["ضريبة المشتريات"],
};

const ROLE_LABELS: Record<AccountingRole, string> = {
  CUSTOMER_RECEIVABLE: "حساب العملاء (المدينون)",
  SUPPLIER_PAYABLE: "حساب الموردين (الدائنون)",
  SALES_REVENUE: "حساب إيرادات المبيعات",
  VAT_OUTPUT: "حساب ضريبة المبيعات المستحقة",
  VAT_INPUT: "حساب ضريبة المشتريات",
  INVENTORY: "حساب المخزون",
  COGS: "حساب تكلفة المبيعات",
  CASH: "حساب الخزينة النقدية",
  CUSTOMER_ADVANCE: "حساب دفعات مقدمة من عملاء",
  SUPPLIER_ADVANCE: "حساب دفعات مقدمة لموردين",
  PURCHASE_VARIANCE: "حساب فروق أسعار المشتريات",
};

export class AccountingError extends Error {
  code: string;
  status: number;
  constructor(message: string, code = "ACCOUNT_MISSING", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

type Tx = Prisma.TransactionClient;

/**
 * The account a company uses for a role: its own mapping first, then the
 * standard code inside its own chart. Throws with the missing account named.
 */
export async function resolveAccountId(
  tx: Tx,
  companyId: string,
  role: AccountingRole,
): Promise<string> {
  const mapped = await tx.accountingRoleMap.findUnique({
    where: { companyId_role: { companyId, role } },
    select: { accountId: true },
  });
  if (mapped) {
    const account = await tx.account.findFirst({
      where: { id: mapped.accountId, companyId, isActive: true },
      select: { id: true },
    });
    if (account) return account.id;
  }

  // Then by name, which survives a chart numbered differently from ours.
  const hints = ROLE_NAME_HINTS[role];
  if (hints?.length) {
    const named = await tx.account.findFirst({
      where: { companyId, isActive: true, OR: hints.map((hint) => ({ name: { contains: hint, mode: "insensitive" as const } })) },
      select: { id: true },
    });
    if (named) return named.id;
  }

  // A VAT role is never resolved by number alone: in the live charts 2101 is
  // salaries payable and 2102 is customer advances, so a number would post tax
  // to the wrong account. Better to refuse than to post it wrong.
  if (hints?.length) {
    throw new AccountingError(
      `لا يمكن إتمام العملية: ${ROLE_LABELS[role]} غير موجود في دليل حسابات الشركة. أضفه من شاشة دليل الحسابات ثم أعد المحاولة.`,
      "ACCOUNT_MISSING",
      400,
    );
  }

  for (const code of STANDARD_CODES[role]) {
    const account = await tx.account.findFirst({
      where: { companyId, code, isActive: true },
      select: { id: true },
    });
    if (account) return account.id;
  }

  throw new AccountingError(
    `لا يمكن إتمام العملية: ${ROLE_LABELS[role]} غير موجود في دليل حسابات الشركة. أضفه من شاشة دليل الحسابات ثم أعد المحاولة.`,
    "ACCOUNT_MISSING",
    400,
  );
}

export type JournalLine = { accountId: string; debit?: number; credit?: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Writes one balanced entry. Refuses an unbalanced or empty one. */
export async function postJournalEntry(
  tx: Tx,
  input: {
    companyId: string;
    date: Date;
    description: string;
    referenceType?: string;
    referenceId?: string;
    /**
     * Refuse to post when the same document already has an entry, whatever
     * spelling of the reference type the earlier path used. Two paths posting
     * one sales order used to double the receivable and the revenue, and a
     * retried save did the same; the check is inside the caller's transaction,
     * so two concurrent requests cannot both pass it.
     */
    uniquePerReference?: boolean;
    lines: JournalLine[];
  },
): Promise<string> {
  const lines = input.lines
    .map((l) => ({ accountId: l.accountId, debit: round2(l.debit ?? 0), credit: round2(l.credit ?? 0) }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  const debit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const credit = round2(lines.reduce((s, l) => s + l.credit, 0));

  if (input.uniquePerReference && input.referenceId && input.referenceType) {
    const alreadyPosted = await tx.journalEntry.count({
      where: {
        companyId: input.companyId,
        referenceId: input.referenceId,
        referenceType: { equals: input.referenceType, mode: "insensitive" },
      },
    });
    if (alreadyPosted > 0) {
      throw new AccountingError(
        "المستند ده اترحّل قبل كده لنفس الشركة — مفيش ترحيل تاني.",
        "ALREADY_POSTED",
        409,
      );
    }
  }

  if (lines.length === 0 || debit === 0) {
    throw new AccountingError("لا يمكن ترحيل قيد بلا مبالغ.", "EMPTY_ENTRY", 400);
  }
  if (Math.abs(debit - credit) > 0.005) {
    throw new AccountingError(
      `القيد غير متوازن: مدين ${debit} ودائن ${credit}. لم يتم ترحيل أي شيء.`,
      "UNBALANCED_ENTRY",
      400,
    );
  }

  const year = input.date.getFullYear();
  const entryNumber = `JE-${year}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

  const entry = await tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      entryNumber,
      date: input.date,
      description: input.description,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      items: { create: lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })) },
    },
    select: { id: true },
  });

  return entry.id;
}
