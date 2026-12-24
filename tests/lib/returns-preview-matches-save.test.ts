import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The preview must show the numbers the save will write.
 *
 * The bug this holds shut: the return preview rendered «إجمالي المرتجع 0.00»
 * over a return worth 500, because the creation read its own rows back through
 * the global client — and a preview never commits, so the global client saw
 * nothing. The save was right and the window was blind, which is worse than no
 * window: an accountant approves a return while looking at zeros.
 *
 * The fake database here behaves like the real one: a transaction sees its own
 * writes, the global client sees only what has been committed.
 */

const mocks = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const committed = new Map<string, Row>();
  const pending = new Map<string, Row>();
  const state = { nextId: 1, closed: false };
  const db = {
    $transaction: vi.fn(),
    returnTransaction: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    product: { findMany: vi.fn() },
    salesOrder: { findUnique: vi.fn() },
    purchaseOrder: { findUnique: vi.fn() },
    documentSequence: { upsert: vi.fn(async () => ({ lastNumber: 46 })), findUnique: vi.fn(), create: vi.fn() },
    $executeRaw: vi.fn(),
  };
  const tx = {
    ...db,
    returnTransaction: {
      create: async (args: { data: Record<string, unknown> }) => {
        const row = { id: `r${(state.nextId += 1)}`, ...args.data };
        pending.set(row.id as string, row);
        return row;
      },
      // A spent transaction client: reading through it after the transaction
      // closed throws, exactly as the real client does.
      findMany: async (args: { where: { id: { in: string[] } } }) => {
        if (state.closed) throw new Error("Transaction already closed");
        return args.where.id.in.map((id) => pending.get(id) ?? committed.get(id)).filter(Boolean);
      },
    },
  };
  return { db, tx, committed, pending, state };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/audit", () => ({
  // The real audit transaction commits: the callback runs in the transaction and
  // its writes land in the committed store.
  auditTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
    mocks.state.closed = false; // a fresh transaction opens its own client
    mocks.pending.clear();
    const result = await fn(mocks.tx);
    for (const [id, row] of mocks.pending) mocks.committed.set(id, row);
    return result;
  },
}));
vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: async () => "RET-2026-000046" }));

import { createSimpleReturns } from "@/lib/returns-create";


const body = {
  companyId: "company3",
  type: "SALE_RETURN",
  customerId: "c1",
  salesOrderId: "so1",
  items: [{ productId: "p1", quantity: 1, unitPrice: 500, salesOrderItemId: "soi1" }],
};

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] };

describe("the return preview shows what the save writes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.committed.clear();
    mocks.db.company.findUnique.mockResolvedValue({ id: "company3" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1" });
    mocks.db.product.findMany.mockResolvedValue([{ id: "p1" }]);
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "so1",
      customerId: "c1",
      companyId: "company3",
      total: 500,
      taxRate: 0,
      discount: 0,
      discountType: "FIXED",
      items: [{ id: "soi1", productId: "p1", quantity: 5, unitPrice: 500, warehouseId: "w1" }],
      returns: [],
    });
    mocks.pending.clear();
    mocks.state.closed = false;
    mocks.db.returnTransaction.findMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) =>
      args.where.id.in.map((id) => mocks.committed.get(id)).filter(Boolean),
    );
  });

  it("reports the same total the save stores", async () => {
    // Preview: the write runs, the transaction is rolled back.
    const previewResponse = await createSimpleReturns(body, actor, async (run) => {
      try {
        return await run(mocks.tx as never);
      } finally {
        mocks.state.closed = true; // the preview's transaction is over
      }
    });
    const preview = await previewResponse.json();
    expect(preview.items).toHaveLength(1);
    expect(preview.total).toBe(500);
    expect(mocks.committed.size).toBe(0);

    // Save: the same body, committed.
    const savedResponse = await createSimpleReturns(body, actor);
    const saved = await savedResponse.json();
    expect(saved.items).toHaveLength(1);
    expect(saved.total).toBe(500);
    expect(mocks.committed.size).toBe(1);

    // The number on the window is the number in the record, and the store it
    // names is the store the record landed in.
    expect(preview.total).toBe(saved.total);
    expect(preview.items[0].warehouseId).toBe("w1");
    expect(saved.items[0].warehouseId).toBe("w1");
    expect(preview.items[0].warehouseId).toBe(saved.items[0].warehouseId);
  });
});
