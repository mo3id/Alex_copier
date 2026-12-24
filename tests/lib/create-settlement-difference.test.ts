import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the chosen difference actually does to the money.
 *
 * Credit balance: the settlement stands for the full amount, so the excess stays
 * on the customer's account as credit — nothing else moves.
 * Cash refund: the excess goes back out of the same treasury, with its own entry
 * and its own movement on the customer's account, so the account ends where the
 * system said it should.
 */

const mocks = vi.hoisted(() => ({
  treasury: vi.fn(),
  journal: vi.fn(),
  customerUpdate: vi.fn(),
  ledgerUpsert: vi.fn(),
}));

vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: vi.fn(async () => "SET-1") }));
vi.mock("@/lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/treasury", () => ({
  ensureDefaultTreasury: vi.fn(async () => ({ id: "t1" })),
  postTreasuryTransaction: mocks.treasury,
}));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: mocks.journal,
  resolveAccountId: vi.fn(async () => "acc-receivable"),
  AccountingError: class AccountingError extends Error {},
}));

import { createSettlementInTx } from "@/lib/settlements/create-settlement";

function fakeTx() {
  return {
    settlement: {
      create: vi.fn(async () => ({
        id: "s1",
        settlementNumber: "SET-1",
        customerId: "cust1",
        amount: 1200,
        direction: "ADDITION",
      })),
      update: vi.fn(async () => ({ id: "s1" })),
    },
    account: { findFirst: vi.fn(async ({ where }: { where: { code?: string } }) => ({ id: `acc-${where.code}` })) },
    customer: { update: mocks.customerUpdate },
    customerLedger: { upsert: mocks.ledgerUpsert },
  };
}

const base = {
  companyId: "c1",
  customerId: "cust1",
  amount: 1200,
  paymentMethod: "CASH" as const,
  reason: "تحصيل",
  direction: "ADDITION" as const,
  collectedBy: "u1",
  verifiedBy: "u1",
  treasuryId: "t1",
};

describe("the settlement difference", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.treasury.mockResolvedValue({ id: "tx1" });
    mocks.journal.mockResolvedValue({ id: "je1" });
    mocks.customerUpdate.mockResolvedValue({});
    mocks.ledgerUpsert.mockResolvedValue({});
  });

  it("leaves the excess on the account when the choice is credit", async () => {
    const tx = fakeTx();
    await createSettlementInTx(tx as never, {
      ...base,
      difference: 200,
      differenceResolution: "CREDIT_BALANCE",
    });

    // One movement: the collection itself.
    expect(mocks.treasury).toHaveBeenCalledTimes(1);
    expect(mocks.treasury.mock.calls[0][1]).toMatchObject({ direction: "IN", amount: 1200 });
    // The whole amount settles the debt; the extra becomes credit.
    expect(mocks.customerUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.customerUpdate.mock.calls[0][0]).toMatchObject({
      data: { remainingDebt: { increment: -1200 } },
    });
  });

  it("gives the excess back in cash when that is the choice", async () => {
    const tx = fakeTx();
    await createSettlementInTx(tx as never, {
      ...base,
      difference: 200,
      differenceResolution: "CASH_REFUND",
    });

    // The collection, then the refund out of the same treasury.
    expect(mocks.treasury).toHaveBeenCalledTimes(2);
    expect(mocks.treasury.mock.calls[1][1]).toMatchObject({
      direction: "OUT",
      amount: 200,
      treasuryId: "t1",
    });
    // The customer's account is put back by the refund: -1200 then +200.
    expect(mocks.customerUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.customerUpdate.mock.calls[1][0]).toMatchObject({
      data: { remainingDebt: { increment: 200 } },
    });
    // Two entries: the settlement and the refund.
    expect(mocks.journal).toHaveBeenCalledTimes(2);
  });

  it("posts nothing extra when the amount matched", async () => {
    const tx = fakeTx();
    await createSettlementInTx(tx as never, { ...base, difference: 0, differenceResolution: null });

    expect(mocks.treasury).toHaveBeenCalledTimes(1);
    expect(mocks.customerUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledTimes(1);
  });

  it("ignores a cash refund when nothing was over-collected", async () => {
    const tx = fakeTx();
    await createSettlementInTx(tx as never, {
      ...base,
      difference: -100,
      differenceResolution: "CASH_REFUND",
    });

    expect(mocks.treasury).toHaveBeenCalledTimes(1);
    expect(mocks.customerUpdate).toHaveBeenCalledTimes(1);
  });
});
