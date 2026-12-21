import { beforeEach, describe, expect, it, vi } from "vitest";

// Defect 32: creating an investor with capital posted the receipt into the
// company's DEFAULT treasury, with no way to choose. Real money landed in the
// company cash box without the accountant seeing it. The treasury is now the
// caller's choice and the save is refused without one.

const mocks = vi.hoisted(() => {
  const tx = {
    investor: { create: vi.fn(async () => ({ id: "inv-1", name: "مستثمر تيست ١", distributions: [] })) },
  };
  return {
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    canActInTreasuryCompany: vi.fn(() => true),
    postTreasuryTransaction: vi.fn(async () => ({ id: "tx-1" })),
    auditTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    tx,
    db: {
      company: { findUnique: vi.fn(async () => ({ id: "company2" })) },
      treasury: { findFirst: vi.fn() },
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/audit", () => ({ auditTransaction: mocks.auditTransaction }));
vi.mock("@/lib/treasury", () => ({ postTreasuryTransaction: mocks.postTreasuryTransaction }));
vi.mock("@/lib/company-scope", () => ({
  canActInTreasuryCompany: mocks.canActInTreasuryCompany,
  reportCompanyIds: vi.fn(() => null),
}));

import { POST } from "@/app/api/investors/route";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/investors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

const base = { name: "مستثمر تيست ١", companyId: "company2", investedAmount: 10000, monthlyProfit: 500 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
  mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
  mocks.canActInTreasuryCompany.mockReturnValue(true);
  mocks.db.treasury.findFirst.mockResolvedValue({ id: "tr-1" });
});

describe("POST /api/investors — capital receipt treasury", () => {
  it("refuses capital with a receipt and no treasury", async () => {
    const res = await post({ ...base, postCapitalReceipt: true });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("TREASURY_REQUIRED");
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("posts the receipt into the chosen treasury", async () => {
    const res = await post({ ...base, postCapitalReceipt: true, treasuryId: "tr-1" });

    expect(res.status).toBeLessThan(300);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.postTreasuryTransaction.mock.calls[0][1]).toMatchObject({ treasuryId: "tr-1", amount: 10000 });
  });

  it("still allows capital with no receipt (historical money)", async () => {
    const res = await post({ ...base, postCapitalReceipt: false });

    expect(res.status).toBeLessThan(300);
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("refuses a treasury from another company", async () => {
    mocks.db.treasury.findFirst.mockResolvedValue(null);

    const res = await post({ ...base, postCapitalReceipt: true, treasuryId: "other" });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("TREASURY_NOT_FOUND");
  });
});
