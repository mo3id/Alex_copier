import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A save must persist, and it must never be answered with a preview.
 *
 * The failure this holds shut: a sale reported «تم الحفظ» with an invoice
 * number, the browser then fetched the order it had just been given and got
 * 404, and the database held nothing. A rolled-back create had answered as a
 * success — which is exactly the shape of the preview branch in this route,
 * the one behind the `x-impact-preview` header.
 *
 * So the two properties are tested together: without the header the row is
 * written and can be read back, and with the header nothing is written at all.
 */

const mocks = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  const db = {
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    engineer: { findUnique: vi.fn() },
    product: { count: vi.fn(), findMany: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    documentSequence: { upsert: vi.fn(async () => ({ lastNumber: 91 })), findUnique: vi.fn(), create: vi.fn() },
    $executeRaw: vi.fn(),
    salesOrder: {
      findUnique: vi.fn(async (args: { where: { id: string } }) => store.get(args.where.id) ?? null),
      findFirst: vi.fn(async (args: { where?: { clientRequestId?: string } }) => {
        const wanted = args?.where?.clientRequestId;
        for (const row of store.values()) if (!wanted || row.clientRequestId === wanted) return row;
        return null;
      }),
      findUniqueOrThrow: vi.fn(async (args: { where: { id: string } }) => {
        const row = store.get(args.where.id);
        if (!row) throw new Error("NOT_FOUND");
        return row;
      }),
      update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = { ...(store.get(args.where.id) ?? {}), ...args.data };
        store.set(args.where.id, row);
        return row;
      }),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        const row = { id: `so-${store.size + 1}`, ...args.data };
        store.set(row.id, row);
        return row;
      }),
      delete: vi.fn(),
    },
    warehouseInventory: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    // The preview reads the boxes and the trade-in devices the save wrote, so a
    // cash sale and a device coming in are described too.
    treasury: { findMany: vi.fn(async () => [{ id: "box1", name: "خزينة", currentBalance: 0 }]) },
    tradeInItem: { findMany: vi.fn(async () => []) },
    stockMovement: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(async () => []) },
    salesOrderItem: { create: vi.fn(), deleteMany: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customerPayment: { create: vi.fn(), deleteMany: vi.fn() },
    installment: { deleteMany: vi.fn() },
    inventorySetting: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ allowNegativeStock: false, warnOnNegativeStock: true }),
      update: vi.fn(),
    },
    returnTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    journalEntry: { count: vi.fn().mockResolvedValue(0), findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    // A transaction that commits only when the callback finishes: a rollback
    // takes the writes with it, which is what the preview relies on.
    $transaction: vi.fn(),
  };
  return { db, store, requireAuth: vi.fn(), requirePageAccess: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: async () => undefined,
  resolveAccountId: async () => "acc-1",
  AccountingError: class extends Error {},
}));
vi.mock("@/lib/sales-treasury", () => ({ postSaleReceiptToTreasury: async () => undefined }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { POST } from "@/app/api/sales/route";

const gm = { id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] };

const body = {
  companyId: "co1",
  customerId: "c1",
  orderType: "SPARE_PART_SALE",
  paymentMethod: "CASH",
  orderDate: "2026-12-24",
  clientRequestId: "req-1",
  items: [{ productId: "p1", quantity: 1, unitPrice: 500 }],
};

const call = (headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("a sales save persists", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.store.clear();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAuth.mockResolvedValue(gm);
    // Snapshot and restore: a throwing callback leaves the store untouched.
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => {
      const snapshot = new Map(mocks.store);
      try {
        return await cb(mocks.db);
      } catch (error) {
        mocks.store.clear();
        for (const [key, value] of snapshot) mocks.store.set(key, value);
        throw error;
      }
    });
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", remainingDebt: 0 });
    mocks.db.product.count.mockResolvedValue(1);
    mocks.db.product.findMany.mockResolvedValue([{ id: "p1", name: "صنف 1" }]);
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w_main_co1" });
    mocks.db.warehouseInventory.findMany.mockResolvedValue([{ productId: "p1", quantity: 10 }]);
  });

  it("answers 201 and the row is readable afterwards", async () => {
    const res = await call();

    expect(res.status).toBe(201);
    const saved = await res.json();
    expect(typeof saved.id).toBe("string");

    // Read it back the way the screen does after the save.
    const readBack = mocks.store.get(saved.id);
    expect(readBack).toBeDefined();
    expect(readBack).toMatchObject({ companyId: "co1", customerId: "c1", total: 500 });
    expect(mocks.db.salesOrder.create).toHaveBeenCalledTimes(1);
  });

  it("never answers a save with the preview shape", async () => {
    const res = await call();
    const saved = await res.json();

    // A preview carries amounts and effects; a save carries the order.
    expect(saved.amounts).toBeUndefined();
    expect(saved.effects).toBeUndefined();
    expect(res.status).toBe(201);
  });

  it("takes the preview branch only on the preview path, and writes nothing", async () => {
    // The preview endpoint forwards to this same handler; it is the only caller
    // whose URL ends in /preview.
    const res = await POST(
      new Request("http://localhost/api/sales/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-impact-preview": "1" },
        body: JSON.stringify(body),
      }),
    );

    expect(res.status).toBe(200);
    expect(mocks.store.size).toBe(0);
    expect(mocks.db.salesOrder.create).toHaveBeenCalled();
  });

  it("a save that carries the preview header still persists", async () => {
    // The header alone must not be able to turn a save into a rolled-back
    // preview: that is how a success message ended up attached to an invoice
    // that was never written.
    const res = await call({ "x-impact-preview": "1" });

    expect(res.status).toBe(201);
    const saved = await res.json();
    expect(mocks.store.get(saved.id)).toBeDefined();
  });
});
