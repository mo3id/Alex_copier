import { postJournalEntry } from "@/lib/accounting/journal";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import type { PrismaTx } from "@/lib/treasury";

/**
 * The workshop keeps its own cash and its own result.
 *
 * Momen's rule: every confirmed entry in a workshop day posts its own entry at
 * the moment it is confirmed — the day's income and expense are never netted
 * into one revenue line at closing time. Closing the day is then a plain
 * transfer of whatever cash is left from the workshop's cash account to the
 * company treasury.
 *
 *   1003 خزنة الورشة          (asset)
 *   4101 إيرادات الورشة       (revenue)
 *   5102 مصروفات الورشة       (expense)   — 5101 is already the payroll expense
 */
export const WORKSHOP_CASH_CODE = "1003";
export const WORKSHOP_REVENUE_CODE = "4101";
export const WORKSHOP_EXPENSE_CODE = "5102";
export const WORKSHOP_JE_REF = "WORKSHOP_TX";
export const WORKSHOP_JE_REVERSAL = "WORKSHOP_TX_REVERSAL";
export const WORKSHOP_HANDOVER_REF = "WORKSHOP_HANDOVER";
export const WORKSHOP_HANDOVER_REVERSAL = "WORKSHOP_HANDOVER_REVERSAL";

const ACCOUNTS = [
  { code: WORKSHOP_CASH_CODE, name: "خزنة الورشة", accountType: "ASSET" as const },
  { code: WORKSHOP_REVENUE_CODE, name: "إيرادات الورشة", accountType: "REVENUE" as const },
  { code: WORKSHOP_EXPENSE_CODE, name: "مصروفات الورشة", accountType: "EXPENSE" as const },
];

type LedgerTx = PrismaTx & {
  account: {
    findFirst: (args: unknown) => Promise<{ id: string } | null>;
    create: (args: unknown) => Promise<{ id: string }>;
  };
};

async function accountId(tx: LedgerTx, companyId: string, code: string, name: string, accountType: string) {
  const existing = await tx.account.findFirst({ where: { companyId, code }, select: { id: true } });
  if (existing) return existing.id;
  const created = await tx.account.create({
    data: { companyId, code, name, accountType, isActive: true },
    select: { id: true },
  });
  return created.id;
}

export async function workshopAccountIds(tx: LedgerTx, companyId: string) {
  const [cash, revenue, expense] = await Promise.all(
    ACCOUNTS.map((account) => accountId(tx, companyId, account.code, account.name, account.accountType)),
  );
  return { cash, revenue, expense };
}

/**
 * The entry a confirmed workshop movement leaves behind. A pending movement has
 * no entry: the money is not booked until someone confirms it.
 */
export async function postWorkshopMovementEntry(
  tx: LedgerTx,
  input: {
    companyId: string;
    movementId: string;
    direction: "IN" | "OUT";
    amount: number;
    reason: string;
    date: Date;
    categoryName?: string | null;
  },
): Promise<void> {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (amount <= 0) return;
  const accounts = await workshopAccountIds(tx, input.companyId);
  const label = input.direction === "IN" ? "وارد" : "صادر";
  const category = input.categoryName ? ` — ${input.categoryName}` : "";
  const lines =
    input.direction === "IN"
      ? [
          { accountId: accounts.cash, debit: amount, credit: 0 },
          { accountId: accounts.revenue, debit: 0, credit: amount },
        ]
      : [
          { accountId: accounts.expense, debit: amount, credit: 0 },
          { accountId: accounts.cash, debit: 0, credit: amount },
        ];
  await postJournalEntry(tx as never, {
    companyId: input.companyId,
    date: input.date,
    description: `يومية الورشة — ${label}: ${input.reason}${category}`,
    referenceType: WORKSHOP_JE_REF,
    referenceId: input.movementId,
    lines,
  });
}

/** Undo a movement's entry without deleting it (reject after confirm, or a reversal). */
export async function reverseWorkshopMovementEntry(
  tx: PrismaTx,
  input: { companyId: string; movementId: string; reason: string },
): Promise<boolean> {
  return closeOutJournalEntries(tx, {
    referenceTypes: [WORKSHOP_JE_REF, WORKSHOP_JE_REVERSAL],
    referenceId: input.movementId,
    companyId: input.companyId,
    reason: input.reason,
    reversalReferenceType: WORKSHOP_JE_REVERSAL,
  });
}

/**
 * The handover entry: the workshop's cash moves into the company treasury.
 * Nothing here is income or expense — the income and expense were booked when
 * each movement was confirmed.
 */
export async function postWorkshopHandoverEntry(
  tx: LedgerTx,
  input: { companyId: string; bookId: string; amount: number; description: string; date: Date; cashAccountId: string },
): Promise<void> {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (amount <= 0) return;
  const workshopCash = await accountId(
    tx,
    input.companyId,
    WORKSHOP_CASH_CODE,
    "خزنة الورشة",
    "ASSET",
  );
  await postJournalEntry(tx as never, {
    companyId: input.companyId,
    date: input.date,
    description: input.description,
    referenceType: WORKSHOP_HANDOVER_REF,
    referenceId: input.bookId,
    lines: [
      { accountId: input.cashAccountId, debit: amount, credit: 0 },
      { accountId: workshopCash, debit: 0, credit: amount },
    ],
  });
}

export async function reverseWorkshopHandoverEntry(
  tx: PrismaTx,
  input: { companyId: string; bookId: string; reason: string },
): Promise<boolean> {
  return closeOutJournalEntries(tx, {
    referenceTypes: [WORKSHOP_HANDOVER_REF, WORKSHOP_HANDOVER_REVERSAL],
    referenceId: input.bookId,
    companyId: input.companyId,
    reason: input.reason,
    reversalReferenceType: WORKSHOP_HANDOVER_REVERSAL,
  });
}
