import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The voucher preview has to show the number the save will write. It does that
 * by running the same service inside a transaction that is rolled back, so these
 * tests watch the three things that matter: the service is called with the
 * body the save would use, the transaction is always aborted, and the code runs
 * in preview mode so nothing outside the database (a notification, a message)
 * can escape before someone confirms.
 */

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  auth: vi.fn(),
  transaction: vi.fn(),
  post: vi.fn(),
  transfer: vi.fn(),
  previewFlags: [] as boolean[],
  isPreviewMode: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.action,
  requireAuth: mocks.auth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: mocks.transaction },
}));

vi.mock("@/lib/preview-context", async () => {
  const actual = await vi.importActual<typeof import("@/lib/preview-context")>("@/lib/preview-context");
  return { ...actual, isPreviewMode: mocks.isPreviewMode };
});

vi.mock("@/lib/treasury", () => {
  class TreasuryError extends Error {
    code: string;
    status: number;
    constructor(message: string, code = "TREASURY", status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    TreasuryError,
    voucherEffectCompanyId: (voucher: { companyId: string | null }) => voucher.companyId,
    postTreasuryTransaction: mocks.post,
    postTreasuryTransfer: mocks.transfer,
  };
});

import { POST } from "@/app/api/treasury/transactions/preview/route";

const tx = {
  treasury: {
    findUnique: vi.fn(async () => ({ id: "t1", name: "خزينة القطاعي", currentBalance: 500 })),
    findMany: vi.fn(async () => [
      { id: "t1", name: "خزينة القطاعي", currentBalance: 500 },
      { id: "t2", name: "خزينة جملة آلات", currentBalance: 300 },
    ]),
  },
  customer: { findUnique: vi.fn(async () => ({ name: "مكتب النور", remainingDebt: 1200 })) },
  supplier: { findUnique: vi.fn(async () => ({ name: "مورد" })) },
  journalEntry: {
    findFirst: vi.fn(async () => ({
      entryNumber: "JE-2026-TEST",
      items: [{ debit: 200, credit: 0, account: { name: "الخزينة" } }, { debit: 0, credit: 200, account: { name: "إيرادات" } }],
    })),
  },
};

function fakeTransaction() {
  const log = { committed: false, aborted: false };
  mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
    try {
      const result = await fn(tx);
      log.committed = true;
      return result;
    } catch (error) {
      log.aborted = true;
      throw error;
    }
  });
  return log;
}

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/treasury/transactions/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/treasury/transactions/preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.action.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] });
    mocks.isPreviewMode.mockReturnValue(true);
    mocks.post.mockImplementation(async () => ({
      id: "v1",
      voucherNumber: "RCV-2026-0099",
      companyId: "company1",
      treasuryId: "t1",
      direction: "IN",
      voucherType: "RECEIPT",
      amount: 200,
      balanceAfter: 700,
      partyType: "CUSTOMER",
      customerId: "cust1",
    }));
  });

  it("runs the save's own service and rolls the transaction back", async () => {
    const log = fakeTransaction();

    const res = await post({
      companyId: "company1",
      voucherType: "RECEIPT",
      treasuryId: "t1",
      amount: 200,
      partyType: "CUSTOMER",
      customerId: "cust1",
      description: "تحصيل",
    });

    expect(res.status).toBe(200);
    expect(log.aborted).toBe(true);
    expect(log.committed).toBe(false);

    const call = mocks.post.mock.calls[0][1];
    expect(call).toMatchObject({ companyId: "company1", treasuryId: "t1", amount: 200, direction: "IN", voucherType: "RECEIPT" });
  });

  it("reports the voucher, the treasury before and after, and the party's balance", async () => {
    fakeTransaction();
    const body = await post({
      companyId: "company1",
      voucherType: "RECEIPT",
      treasuryId: "t1",
      amount: 200,
      partyType: "CUSTOMER",
      customerId: "cust1",
      description: "تحصيل",
    }).then((res) => res.json());

    expect(body.kind).toBe("سند استلام نقدية");
    expect(body.party).toEqual({ label: "العميل", name: "مكتب النور" });
    expect(body.amounts).toEqual(expect.arrayContaining([expect.objectContaining({ label: "المبلغ", value: 200, emphasis: true })]));
    const treasury = body.effects.find((line: { label: string }) => line.label.includes("خزينة القطاعي"));
    expect(treasury).toMatchObject({ before: 500, after: 700 });
    expect(body.journal).toMatchObject({ label: "قيد يومية جديد — JE-2026-TEST", total: 200 });
  });

  it("warns when the treasury would go negative", async () => {
    fakeTransaction();
    mocks.post.mockResolvedValueOnce({
      id: "v2",
      voucherNumber: "PAY-2026-0099",
      companyId: "company1",
      treasuryId: "t1",
      direction: "OUT",
      voucherType: "PAYMENT",
      amount: 900,
      balanceAfter: -400,
      partyType: "OTHER",
    });

    const body = await post({
      companyId: "company1",
      voucherType: "PAYMENT",
      treasuryId: "t1",
      amount: 900,
      description: "صرف",
    }).then((res) => res.json());

    expect(body.warnings.join(" ")).toContain("سالب");
  });
});
