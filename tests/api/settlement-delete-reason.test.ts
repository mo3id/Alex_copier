import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A deleted settlement keeps the reason it was deleted for.
 *
 * The screen used to ask one bare line — «هل تريد الحذف؟» — and the route threw
 * the answer away. The dialog now names the settlement, says what the delete
 * undoes (a verified settlement reverses its treasury voucher and the customer
 * balance; an initial one has posted nothing), and asks why; the reason lands in
 * the audit row beside the record it belongs to.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    settlement: { delete: vi.fn() },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    treasuryTransaction: { update: vi.fn() },
    treasury: { update: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const db = {
    settlement: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    tx,
    db,
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(),
    recordAudit: vi.fn(),
    claimAudit: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.requireAction, requireAuth: mocks.requireAuth }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  recordAudit: mocks.recordAudit,
  claimAudit: mocks.claimAudit,
  auditEntryDeletion: vi.fn(),
}));

import { DELETE } from "@/app/api/settlements/[id]/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const call = (body?: unknown) =>
  DELETE(
    new Request("http://localhost/api/settlements/s1", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "s1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue(actor);
  mocks.requireAuth.mockResolvedValue(actor);
  mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.db.settlement.findUnique.mockResolvedValue({
    id: "s1",
    settlementNumber: "STL-1",
    companyId: "company1",
    customerId: "c1",
    amount: 100,
    direction: "ADDITION",
    status: "INITIAL",
  });
});

describe("deleting a settlement", () => {
  it("records the reason on the initial settlement it deletes", async () => {
    const res = await call({ reason: "اتسجلت بالغلط على عميل تاني" });
    expect(res.status).toBe(200);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        entity: "Settlement",
        action: "DELETE",
        before: expect.objectContaining({ deleteReason: "اتسجلت بالغلط على عميل تاني" }),
      }),
    );
  });

  it("still deletes when the caller sends no reason", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({ before: expect.objectContaining({ deleteReason: null }) }),
    );
  });
});
