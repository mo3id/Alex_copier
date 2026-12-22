import { describe, expect, it, vi } from "vitest";

const posted: { description: string; lines: { accountId: string; debit?: number; credit?: number }[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: vi.fn(async (_tx: unknown, input: { description: string; lines: never[] }) => {
    posted.push({ description: input.description, lines: input.lines });
    return "je-1";
  }),
  resolveAccountId: vi.fn(async () => "acc-receivable"),
  AccountingError: class extends Error {},
}));

import { postTreasuryVoucherJournal } from "@/lib/treasury-journal";

function txWith(customerDebt: number, existingAdvance: string | null) {
  return {
    journalEntry: { deleteMany: async () => ({ count: 0 }) },
    treasury: { findUnique: async () => ({ accountId: "cash-1", name: "خزينة تيست ١" }) },
    account: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.code === "1100" ? { id: "acc-receivable" } : existingAdvance ? { id: existingAdvance, name: "دفعات مقدمة من عملاء" } : null,
      create: async () => ({ id: "adv-created" }),
    },
    customer: { findUnique: async () => ({ remainingDebt: customerDebt }) },
    expenseCategory: { findUnique: async () => null },
  };
}

const voucher = {
  id: "tx-1",
  voucherNumber: "RCV-2026-0013",
  companyId: "c1",
  treasuryId: "t1",
  direction: "IN" as const,
  voucherType: "RECEIPT",
  amount: 100,
  transactionDate: new Date("2026-12-21"),
  partyType: "CUSTOMER",
  customerId: "cust-1",
};

describe("QA defect 22: an overpayment goes to advances, not a negative receivable", () => {
  it("splits the receipt when the customer owes nothing", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(0, null) as never, voucher);
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "adv-created", debit: 0, credit: 100 },
    ]);
  });

  it("credits the debt first and only the excess to advances", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(40, "adv-1") as never, voucher);
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "acc-receivable", debit: 0, credit: 40 },
      { accountId: "adv-1", debit: 0, credit: 60 },
    ]);
  });

  it("leaves a normal collection alone when the debt covers it", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(500, "adv-1") as never, voucher);
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "acc-receivable", debit: 0, credit: 100 },
    ]);
  });
});

describe("QA 22/12 defect 2: a collection of a real invoice closes the receivable", () => {
  // The voucher now carries the debt the caller read before the payment moved
  // it, because reading the row afterwards always showed zero.
  it("closes 1100 instead of booking the whole receipt as an advance", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(0, "adv-1") as never, voucher, { receivableBefore: 100 });
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "acc-receivable", debit: 0, credit: 100 },
    ]);
  });

  it("still splits a real overpayment against the debt before the receipt", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(0, "adv-1") as never, voucher, { receivableBefore: 40 });
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "acc-receivable", debit: 0, credit: 40 },
      { accountId: "adv-1", debit: 0, credit: 60 },
    ]);
  });

  it("puts the whole receipt on advances when nothing was owed before it", async () => {
    posted.length = 0;
    await postTreasuryVoucherJournal(txWith(0, "adv-1") as never, voucher, { receivableBefore: 0 });
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 100, credit: 0 },
      { accountId: "adv-1", debit: 0, credit: 100 },
    ]);
  });
});
