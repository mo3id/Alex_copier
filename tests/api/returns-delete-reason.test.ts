import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A deleted return keeps the reason it was deleted for, and says what it undid.
 *
 * The screen asked one line and the route threw the answer away. The dialog now
 * names the return, the item, the quantity and the amount, says the treasury
 * movement and the balance come back, and asks why — and the reason is written
 * beside the record it belongs to.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    returnTransaction: { delete: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
    warehouseInventory: { findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    stockMovement: { create: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const db = {
    returnTransaction: { findUnique: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    tx,
    db,
    requireAction: vi.fn(),
    auditTransaction: vi.fn(),
    recordAudit: vi.fn(),
    claimAudit: vi.fn(),
    claimStatusTransition: vi.fn(),
    reverseSimpleReturnEffects: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.requireAction, requireAuth: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  recordAudit: mocks.recordAudit,
  claimAudit: mocks.claimAudit,
  claimStatusTransition: mocks.claimStatusTransition,
  auditEntryDeletion: vi.fn(),
}));
vi.mock("@/lib/returns-simple", () => ({
  isSimpleReturn: () => true,
  reverseSimpleReturnEffects: mocks.reverseSimpleReturnEffects,
  postSimpleReturnEffects: vi.fn(),
}));

import { DELETE } from "@/app/api/returns/[id]/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const call = (body?: unknown) =>
  DELETE(
    new Request("http://localhost/api/returns/r1", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "r1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue(actor);
  mocks.claimStatusTransition.mockResolvedValue({ count: 1 });
  mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.db.returnTransaction.findUnique.mockResolvedValue({
    id: "r1",
    returnNumber: "RET-1",
    companyId: "company1",
    type: "SALE_RETURN",
    status: "APPROVED",
    quantity: 1,
    total: 500,
    productId: "p1",
    warehouseId: null,
    customerId: null,
    salesOrderId: null,
  });
});

describe("deleting a return", () => {
  it("writes the reason beside the record it deletes", async () => {
    const res = await call({ reason: "اتسجل على الفاتورة الغلط" });
    expect(res.status).toBe(200);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        entity: "ReturnTransaction",
        action: "DELETE",
        before: expect.objectContaining({ deleteReason: "اتسجل على الفاتورة الغلط", returnNumber: "RET-1" }),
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
