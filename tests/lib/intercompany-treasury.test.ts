import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  postTreasuryTransaction: vi.fn(),
  validateTreasuryForCompany: vi.fn(),
  ensureDefaultTreasury: vi.fn(),
}));

vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    validateTreasuryForCompany: mocks.validateTreasuryForCompany,
    ensureDefaultTreasury: mocks.ensureDefaultTreasury,
  };
});

import { icTreasuryMatch, icTreasuryPrefix, internalCashAmount, postInterCompanyTreasury } from "@/lib/intercompany-treasury";

function fakeTx(balance: number) {
  return {
    treasury: {
      findUnique: vi.fn().mockResolvedValue({ id: "pay_tr", name: "خزينة الدفع", currentBalance: balance }),
    },
  } as never;
}

const baseInput = {
  invoiceNumber: "IC-9",
  fromCompanyId: "cmp_seller",
  toCompanyId: "cmp_buyer",
  amount: 150,
  actorId: "user_1",
};

describe("intercompany treasury helpers", () => {
  it("uses the [IC] invoice prefix", () => {
    expect(icTreasuryPrefix("IC-1")).toBe("[IC] IC-1");
  });
  it("matches up to the separator so IC-1 does not catch IC-10", () => {
    expect(icTreasuryMatch("IC-1")).toBe("[IC] IC-1 —");
    expect(`[IC] IC-10 — دفع قيمة شراء داخلي`.startsWith(icTreasuryMatch("IC-1"))).toBe(false);
  });
  it("cash payment settles the full internal total", () => {
    expect(internalCashAmount("CASH", 0, 150)).toBe(150);
  });
  it("credit payment settles only what was paid, capped at the total", () => {
    expect(internalCashAmount("CREDIT", 0, 150)).toBe(0);
    expect(internalCashAmount("CREDIT", 60, 150)).toBe(60);
    expect(internalCashAmount("CREDIT", 999, 150)).toBe(150);
  });
});

describe("postInterCompanyTreasury", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.validateTreasuryForCompany.mockResolvedValue("pay_tr");
    mocks.ensureDefaultTreasury.mockResolvedValue({ id: "seller_tr", companyId: "cmp_seller" });
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tx_1" });
  });

  it("blocks a payment that would overdraw the treasury unless confirmed", async () => {
    await expect(
      postInterCompanyTreasury(fakeTx(100), { ...baseInput, toTreasuryId: "pay_tr" }),
    ).rejects.toMatchObject({ code: "INTERCOMPANY_TREASURY_INSUFFICIENT", status: 409 });
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("posts both legs with the chosen treasuries when the balance is enough", async () => {
    await postInterCompanyTreasury(fakeTx(500), { ...baseInput, toTreasuryId: "pay_tr" });
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(2);
    expect(mocks.postTreasuryTransaction.mock.calls[0][1]).toMatchObject({
      companyId: "cmp_buyer",
      treasuryId: "pay_tr",
      direction: "OUT",
      amount: 150,
      allowNegativeOverride: false,
    });
    expect(mocks.postTreasuryTransaction.mock.calls[1][1]).toMatchObject({
      companyId: "cmp_seller",
      treasuryId: "seller_tr",
      direction: "IN",
      amount: 150,
    });
  });

  it("lets a confirmed overdraw through explicitly", async () => {
    await postInterCompanyTreasury(fakeTx(10), {
      ...baseInput,
      toTreasuryId: "pay_tr",
      confirmNegativeTreasury: true,
    });
    expect(mocks.postTreasuryTransaction.mock.calls[0][1]).toMatchObject({ allowNegativeOverride: true });
  });
});
