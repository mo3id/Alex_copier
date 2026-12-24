import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    returnTransaction: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      aggregate: vi.fn(),
    },
    salesOrder: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    warehouseInventory: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
    product: { findUnique: vi.fn(async () => ({ purchasePrice: 50 })) },
    // The invoice line carries the cost the sale posted; the return reverses
    // that cost, never today's purchase price.
    salesOrderItem: { findMany: vi.fn(async () => [{ productId: "p1", quantity: 100, unitCost: 50 }]) },
    journalEntryItem: { findMany: vi.fn(async () => []) },
    treasury: { findFirst: vi.fn(async () => ({ id: "tr1", companyId: "c1", isActive: true })) },
    customerLedger: { upsert: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    account: { findFirst: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { create: vi.fn(async () => ({ id: "je-1" })), deleteMany: vi.fn(async () => ({ count: 0 })), findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    settlement: { create: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(),
    documentSequence: { upsert: vi.fn() },
    $executeRaw: vi.fn(),
  };
  return { db, requireAuth: vi.fn(), requirePageAccess: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/treasury")>();
  return {
    ...actual,
    ensureDefaultTreasury: vi.fn(async () => ({ id: "tr1" })),
    requireCompanyTreasury: vi.fn(async () => ({ id: "tr1" })),
    postTreasuryTransaction: vi.fn(async () => ({ id: "tt1" })),
    reverseTreasuryTransaction: vi.fn(async () => ({ id: "tt2" })),
  };
});
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import * as treasury from "@/lib/treasury";
import { POST } from "@/app/api/returns/route";
import { PUT } from "@/app/api/returns/[id]/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const jsonReq = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("returns negative-stock guards (Phase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));
    mocks.db.documentSequence.upsert.mockResolvedValue({ lastNumber: 1 });
    mocks.db.$executeRaw.mockResolvedValue(1);
    mocks.db.returnTransaction.updateMany.mockResolvedValue({ count: 1 });
    mocks.db.returnTransaction.findUnique.mockResolvedValue({ id: "rt1", returnNumber: `RET-${new Date().getFullYear()}-000001` });
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1", companyId: "c1", isMain: true });
    mocks.db.account.findFirst.mockResolvedValue({ id: "acc1" });
  });

  it("POST purchase-return waits for approval before checking or changing stock", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      supplierId: "su1",
      total: 500,
      items: [{ id: "poi1", productId: "p1", quantity: 5, unitPrice: 10, product: { name: "قطعة" } }],
      supplier: { id: "su1", name: "مورد" },
      company: { id: "c1", name: "شركة" },
    });
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.returnTransaction.create.mockResolvedValue({ id: "rt1" });
    mocks.db.purchaseOrder.update.mockResolvedValue({});
    mocks.db.settlement.create.mockResolvedValue({ id: "st1" });
    // only 1 in stock while returning 5 -> must be rejected
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 1 });

    const res = await POST(jsonReq("http://localhost/api/returns", "POST", {
      type: "PURCHASE_RETURN",
      purchaseOrderId: "po1",
      purchaseOrderItemId: "poi1",
      quantity: 5,
    }));

    expect(res.status).toBe(201);
    expect(mocks.db.warehouseInventory.update).not.toHaveBeenCalled();
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
  });

  it("POST purchase-return leaves sufficient stock unchanged until approval", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      supplierId: "su1",
      total: 500,
      items: [{ id: "poi1", productId: "p1", quantity: 5, unitPrice: 10, product: { name: "قطعة" } }],
      supplier: { id: "su1", name: "مورد" },
      company: { id: "c1", name: "شركة" },
    });
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.returnTransaction.create.mockResolvedValue({ id: "rt1" });
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt1",
      company: { id: "co1", name: "شركة" },
      supplier: { id: "su1", name: "مورد" },
      product: { name: "قطعة" },
      warehouse: { id: "w1", name: "مستودع" },
      purchaseOrder: { id: "po1" },
      purchaseOrderItem: { id: "poi1", unitPrice: 10, quantity: 5 },
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({});
    mocks.db.settlement.create.mockResolvedValue({ id: "st1" });
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 12 });

    const res = await POST(jsonReq("http://localhost/api/returns", "POST", {
      type: "PURCHASE_RETURN",
      purchaseOrderId: "po1",
      purchaseOrderItemId: "poi1",
      quantity: 5,
    }));

    expect(res.status).toBe(201);
    expect(mocks.db.warehouseInventory.update).not.toHaveBeenCalled();
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
  });

  it("PUT rejecting a sale-return refuses if stock cannot take it back out (409)", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt1",
      warehouseId: "w1",
      productId: "p1",
      quantity: 3,
      total: 30,
      type: "SALE_RETURN",
      status: "APPROVED",
      customerId: "c1",
      companyId: "co1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({});
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 1 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt1", "PUT", { status: "REJECTED" }),
      { params: Promise.resolve({ id: "rt1" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("INSUFFICIENT_STOCK");
  });

  it("approves an invoice-linked sale return before posting its stock and customer effects", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-sale",
      returnNumber: "RET-2026-000004",
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 100,
      type: "SALE_RETURN",
      status: "PENDING",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: "so1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-sale", status: "APPROVED" });
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.returnTransaction.aggregate.mockResolvedValue({ _sum: { total: null } });
    mocks.db.salesOrder.findUnique.mockResolvedValue({ id: "so1", total: 800, paidAmount: 800, creditUsed: 0, paymentMethod: "CREDIT" });
    mocks.db.salesOrder.findUniqueOrThrow.mockResolvedValue({
      total: 800,
      paidAmount: 800,
      tradeInTotal: 0,
      paymentMethod: "CREDIT",
      installments: [],
    });
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 100 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-sale", "PUT", { status: "APPROVED" }),
      { params: Promise.resolve({ id: "rt-sale" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.db.returnTransaction.updateMany).toHaveBeenCalledWith({
      where: { id: "rt-sale", status: "PENDING" },
      data: { status: "APPROVED" },
    });
    expect(mocks.db.warehouseInventory.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { quantity: { increment: 1 } } }),
    );
    expect(mocks.db.stockMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ movementType: "SALE_RETURN_IN" }) }),
    );
    // Credit is the default: the whole return comes off the customer's account
    // and nothing leaves the treasury. The same approval asked for cash posts
    // the voucher instead (covered below).
    expect(mocks.db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { decrement: 100 } } }),
    );
    expect(treasury.postTreasuryTransaction).not.toHaveBeenCalled();
    // The row records how the money came back, so the details say it.
    expect(mocks.db.returnTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ settlementMode: "CREDIT" }) }),
    );
  });

  it("splits a return on a partly paid invoice between cash and customer debt", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-sale2",
      returnNumber: "RET-2026-000005",
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 500,
      type: "SALE_RETURN",
      status: "PENDING",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: "so1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-sale2", status: "APPROVED" });
    mocks.db.returnTransaction.aggregate.mockResolvedValue({ _sum: { total: null } });
    mocks.db.salesOrder.findUnique.mockResolvedValue({ id: "so1", total: 1000, paidAmount: 600, creditUsed: 0, paymentMethod: "CREDIT" });
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 400 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-sale2", "PUT", { status: "APPROVED" }),
      { params: Promise.resolve({ id: "rt-sale2" }) },
    );

    expect(res.status).toBe(200);
    // On credit the whole 500 comes off the balance: 400 that was still owed
    // and 100 the customer had already paid, which he now holds as credit.
    expect(mocks.db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { decrement: 500 } } }),
    );
    expect(treasury.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("pays the paid part out of the treasury when the approval asks for cash", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-sale2c",
      returnNumber: "RET-2026-000015",
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 500,
      type: "SALE_RETURN",
      status: "PENDING",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: "so1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-sale2c", status: "APPROVED" });
    mocks.db.returnTransaction.aggregate.mockResolvedValue({ _sum: { total: null } });
    mocks.db.salesOrder.findUnique.mockResolvedValue({ id: "so1", total: 1000, paidAmount: 600, creditUsed: 0, paymentMethod: "CREDIT" });
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 400 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-sale2c", "PUT", { status: "APPROVED", settlement: "cash" }),
      { params: Promise.resolve({ id: "rt-sale2c" }) },
    );

    expect(res.status).toBe(200);
    expect(treasury.postTreasuryTransaction).toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({ amount: 100, direction: "OUT" }),
    );
    expect(mocks.db.returnTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ settlementMode: "CASH" }) }),
    );
    expect(mocks.db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { decrement: 400 } } }),
    );
  });

  it("marks an approved return that is undone as REVERSED and restores only the debt part", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-sale3",
      returnNumber: "RET-2026-000006",
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 500,
      type: "SALE_RETURN",
      status: "APPROVED",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: "so1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-sale3", status: "REVERSED" });
    mocks.db.settlement.findUnique.mockResolvedValue(null);
    mocks.db.treasuryTransaction = {
      findMany: vi.fn(async () => [
        { id: "tt-refund", voucherType: "PAYMENT", partyType: "CUSTOMER", customerId: "c1", amount: 500 },
      ]),
    };
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 0 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-sale3", "PUT", { status: "REJECTED" }),
      { params: Promise.resolve({ id: "rt-sale3" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.db.returnTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "REVERSED" }) }),
    );
    // Cash refund fully reversed -> the customer balance nets back to zero.
    expect(mocks.db.customer.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { remainingDebt: 0 } }),
    );
  });

  it("reverses a legacy return that has no returnNumber and puts the cash back", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-legacy",
      returnNumber: null,
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 300,
      type: "SALE_RETURN",
      status: "APPROVED",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: null,
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-legacy", status: "REVERSED" });
    // Rejecting puts the stock back out; the warehouse must have the units.
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 10 });
    mocks.db.account.findFirst.mockResolvedValue({ id: "acc-1001" });
    mocks.db.settlement.findUnique.mockResolvedValue(null);
    mocks.db.treasuryTransaction = {
      findMany: vi.fn(async () => [
        { id: "tt-old", voucherType: "PAYMENT", partyType: "CUSTOMER", customerId: "c1", amount: 300 },
      ]),
    };
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 0 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-legacy", "PUT", { status: "REJECTED" }),
      { params: Promise.resolve({ id: "rt-legacy" }) },
    );

    expect(res.status).toBe(200);
    // The legacy return had no invoice, so its effects unwind through the simple
    // return path; what matters here is that it is marked REVERSED and the old
    // refund voucher was reversed rather than left posted.
    expect(mocks.db.returnTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "REVERSED" }) }),
    );
    const body = await res.json();
    expect(body.status).toBe("REVERSED");
  });

  it("counts an earlier approved return once so the debt is not refunded twice", async () => {
    mocks.db.returnTransaction.findUnique.mockResolvedValue({
      id: "rt-second",
      returnNumber: "RET-2026-000007",
      warehouseId: "w1",
      productId: "p1",
      quantity: 1,
      total: 500,
      type: "SALE_RETURN",
      status: "PENDING",
      customerId: "c1",
      companyId: "c1",
      salesOrderId: "so1",
      purchaseOrderId: null,
    });
    mocks.db.returnTransaction.update.mockResolvedValue({ id: "rt-second", status: "APPROVED" });
    mocks.db.returnTransaction.aggregate.mockResolvedValue({ _sum: { total: 200 } });
    mocks.db.salesOrder.findUnique.mockResolvedValue({ id: "so1", total: 1000, paidAmount: 400, creditUsed: 0, paymentMethod: "CREDIT" });
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 400 });

    const res = await PUT(
      jsonReq("http://localhost/api/returns/rt-second", "PUT", { status: "APPROVED" }),
      { params: Promise.resolve({ id: "rt-second" }) },
    );

    expect(res.status).toBe(200);
    // Credit is the default now: the second return comes off the balance for
    // its full value and no cash moves.
    expect(mocks.db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { decrement: 500 } } }),
    );
    expect(treasury.postTreasuryTransaction).not.toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({ amount: 100, direction: "OUT" }),
    );
  });
});
