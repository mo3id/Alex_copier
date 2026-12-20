import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { treasuryTransaction: { findUnique: vi.fn() }, $transaction: vi.fn() },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  deleteVoucher: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.requireAction, requireAuth: mocks.requireAuth, requirePageAccess: vi.fn() }));
vi.mock("@/lib/company-scope", () => ({ canActInTreasuryCompany: () => true }));
vi.mock("@/lib/treasury", () => ({
  TreasuryError: class extends Error {},
  softDeleteTreasuryTransaction: mocks.deleteVoucher,
  reverseTreasuryTransaction: vi.fn(),
  editTreasuryTransaction: vi.fn(),
  writeTreasuryAudit: vi.fn(),
}));

import { DELETE } from "@/app/api/treasury/transactions/[id]/route";

const callDelete = () => DELETE(new Request("http://localhost/api/treasury/transactions/example", {
  method: "DELETE",
  body: JSON.stringify({ reason: "حذف سند مكرر تجريبي" }),
}), { params: Promise.resolve({ id: "example" }) });

describe("history-aware treasury delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1" });
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue({ id: "example", companyId: "company1" });
  });

  it("gives exactly one atomic delete enough time for a historical ledger", async () => {
    const tx = { id: "transaction", auditLog: { create: vi.fn(async () => ({})) } };
    mocks.db.$transaction.mockImplementationOnce((run) => run(tx));
    mocks.deleteVoucher.mockResolvedValueOnce({ id: "example", isDeleted: true });
    const response = await callDelete();
    expect(response.status).toBe(200);
    expect(mocks.db.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.db.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 30_000, maxWait: 10_000 });
    expect(mocks.deleteVoucher).toHaveBeenCalledWith(tx, "example", "u1", "حذف سند مكرر تجريبي");
  });

  it("explains an unfinished transaction in Arabic without retrying or leaking driver text", async () => {
    mocks.db.$transaction.mockRejectedValueOnce({ code: "P2028", message: "Internal driver information" });
    const response = await callDelete();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ code: "P2028", requestId: expect.any(String) });
    expect(body.error).toContain("حدّث الصفحة وتأكد من حالة السجل");
    expect(body.error).not.toContain("Internal driver information");
    expect(mocks.db.$transaction).toHaveBeenCalledTimes(1);
  });
});
