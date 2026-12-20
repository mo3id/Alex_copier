import { beforeEach, describe, expect, it, vi } from "vitest";

const { post, reverse, tx, db } = vi.hoisted(() => {
  const tx = {
    contract: { create: vi.fn(), findUnique: vi.fn(), delete: vi.fn(), findFirst: vi.fn(async () => ({ contractNumber: "CTR-2026-0007" })) },
    treasuryTransaction: { findMany: vi.fn(), updateMany: vi.fn() },
    visit: { updateMany: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { findMany: vi.fn(async () => []), deleteMany: vi.fn(async () => ({ count: 0 })) },
  };
  return {
    post: vi.fn(),
    reverse: vi.fn(),
    tx,
    db: {
      customer: { findUnique: vi.fn() },
      machine: { count: vi.fn() },
      contract: { findUnique: vi.fn(async () => ({ id: "ct1", companyId: "co1", contractNumber: "CTR-1" })) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(async () => ({ id: "u1" })),
  requirePageAccess: vi.fn(async () => ({ id: "u1" })),
  requireAction: vi.fn(async () => ({ id: "u1" })),
}));
vi.mock("@/lib/treasury", async () => {
  class TreasuryError extends Error {
    code: string;
    status: number;
    constructor(m: string, c: string, s = 400) { super(m); this.code = c; this.status = s; }
  }
  return { postTreasuryTransaction: post, reverseTreasuryTransaction: reverse, TreasuryError };
});

import { POST } from "@/app/api/contracts/route";
import { DELETE } from "@/app/api/contracts/[id]/route";

describe("contracts with a paid amount (T8, T9)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.contract.findFirst.mockResolvedValue({ contractNumber: `CTR-${new Date().getFullYear()}-0007` });
    db.customer.findUnique.mockResolvedValue({ id: "c1" });
    tx.contract.create.mockResolvedValue({ id: "ct1", contractType: "MAINTENANCE" });
  });

  it("creates a contract paid 300 and posts a 300 receipt in the same transaction", async () => {
    const res = await POST(new Request("http://x/api/contracts", {
      method: "POST",
      body: JSON.stringify({
        customerId: "c1", companyId: "co1", contractType: "MAINTENANCE_ONLY", billingCycle: "MONTHLY",
        startDate: "2026-12-01", endDate: "2027-12-01", value: 1000, amountPaid: 300,
      }),
    }));
    expect(res.status).toBe(201);
    expect(post).toHaveBeenCalledTimes(1);
    expect(tx.contract.create.mock.calls[0][0].data.contractNumber).toMatch(/^CTR-\d{4}-0008$/);
    expect(post.mock.calls[0][1]).toMatchObject({ amount: 300, direction: "IN", contractId: "ct1", companyId: "co1" });
  });

  it("deletes a paid contract by reversing the receipt first", async () => {
    tx.contract.findUnique.mockResolvedValue({ contractNumber: "CTR-1" });
    tx.treasuryTransaction.findMany.mockResolvedValue([{ id: "r1" }]);
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id: "ct1" }) });
    expect(res.status).toBe(200);
    expect(reverse).toHaveBeenCalledWith(tx, "r1", "u1", expect.stringContaining("CTR-1"));
    expect(tx.treasuryTransaction.updateMany).toHaveBeenCalled();
    expect(tx.contract.delete).toHaveBeenCalledWith({ where: { id: "ct1" } });
  });

  it("returns the treasury reason instead of a generic failure", async () => {
    tx.contract.findUnique.mockResolvedValue({ contractNumber: "CTR-1" });
    tx.treasuryTransaction.findMany.mockResolvedValue([{ id: "r1" }]);
    const { TreasuryError } = await import("@/lib/treasury");
    reverse.mockRejectedValueOnce(new TreasuryError("الخزينة مغلقة", "TREASURY_CLOSED", 409));
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id: "ct1" }) });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("الخزينة مغلقة");
  });
});
