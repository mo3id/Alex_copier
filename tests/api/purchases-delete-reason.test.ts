import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A deleted purchase invoice keeps the reason it was deleted for.
 *
 * The dialog names the invoice, its lines, the stock that comes back, the
 * supplier payment and shipping it reverses, and the balance it restores — and
 * asks why. The reason lands in the audit row beside the invoice it removes.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    purchaseOrder: { findUnique: vi.fn(), delete: vi.fn() },
    supplierPayment: { deleteMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const db = {
    purchaseOrder: { findUnique: vi.fn() },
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
    reversePurchaseFromStock: vi.fn(),
    reversePurchasePayment: vi.fn(),
    reversePurchaseShipping: vi.fn(),
    closeOutPurchaseJournal: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requirePageAccess: vi.fn(),
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  recordAudit: mocks.recordAudit,
  claimAudit: mocks.claimAudit,
}));
vi.mock("@/lib/stock-movement-helper", () => ({
  reversePurchaseFromStock: mocks.reversePurchaseFromStock,
  receivePurchaseIntoStock: vi.fn(),
  syncPurchaseStockAfterEdit: vi.fn(),
  findOrCreateMainWarehouse: vi.fn(),
  PurchaseStockReversalError: class extends Error {},
}));
vi.mock("@/lib/purchase-payment", () => ({
  reversePurchasePayment: mocks.reversePurchasePayment,
  syncPurchasePayment: vi.fn(),
}));
vi.mock("@/lib/purchase-shipping", () => ({
  reversePurchaseShipping: mocks.reversePurchaseShipping,
  syncPurchaseShipping: vi.fn(),
}));
vi.mock("@/lib/purchase-journal", () => ({
  closeOutPurchaseJournal: mocks.closeOutPurchaseJournal,
  syncPurchaseJournal: vi.fn(),
  unreceiveRemovesJournal: vi.fn(),
}));

import { DELETE } from "@/app/api/purchases/[id]/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const call = (body?: unknown) =>
  DELETE(
    new Request("http://localhost/api/purchases/po1", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "po1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue(actor);
  mocks.requireAuth.mockResolvedValue(actor);
  mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.db.purchaseOrder.findUnique.mockResolvedValue({
    id: "po1",
    status: "RECEIVED",
    companyId: "company1",
    orderNumber: "PO-1",
  });
  mocks.tx.purchaseOrder.findUnique.mockResolvedValue({ id: "po1", orderNumber: "PO-1", items: [] });
  mocks.tx.purchaseOrder.delete.mockResolvedValue({ id: "po1" });
  mocks.tx.supplierPayment.deleteMany.mockResolvedValue({ count: 0 });
});

describe("deleting a purchase invoice", () => {
  it("writes the reason beside the invoice it deletes", async () => {
    const res = await call({ reason: "الفاتورة اتسجلت مرتين" });
    expect(res.status).toBe(200);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        entity: "PurchaseOrder",
        action: "DELETE",
        before: expect.objectContaining({ deleteReason: "الفاتورة اتسجلت مرتين" }),
      }),
    );
  });
});
