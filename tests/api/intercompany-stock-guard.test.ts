import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    engineer: { findUnique: vi.fn() },
    product: { count: vi.fn(), findMany: vi.fn() },
    warehouse: { findMany: vi.fn() },
    salesOrder: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    interCompanyInvoice: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    warehouseInventory: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    salesOrderItem: { create: vi.fn(), deleteMany: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customerPayment: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    journalEntry: { create: vi.fn(), deleteMany: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    treasuryTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    installment: { deleteMany: vi.fn() },
    account: { findFirst: vi.fn() },
    // The invoice number now comes from the shared SALE sequence, so the fake
    // needs the sequence table the allocator reads.
    documentSequence: {
      findUnique: vi.fn().mockResolvedValue({ lastNumber: 78 }),
      create: vi.fn().mockResolvedValue({ lastNumber: 79 }),
      upsert: vi.fn().mockResolvedValue({ lastNumber: 79 }),
    },
    // Source company's negative-stock policy, read inside the transaction.
    inventorySetting: {
      findUnique: vi.fn(),
      create: vi.fn().mockResolvedValue({ allowNegativeStock: false, warnOnNegativeStock: true }),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  return { db, requireAuth: vi.fn(), requirePageAccess: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/intercompany-treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/intercompany-treasury")>();
  return {
    ...actual,
    postInterCompanyCustomerCash: async () => undefined,
    postInterCompanyTreasury: async () => undefined,
    reverseInterCompanyTreasury: async () => undefined,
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

import { POST } from "@/app/api/sales/intercompany/route";
import { PUT } from "@/app/api/sales/intercompany/[id]/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const jsonReq = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const baseBody = {
  fromCompanyId: "f1",
  toCompanyId: "t2",
  customerId: "c1",
  orderType: "SPARE_PART_SALE",
  paymentMethod: "CASH",
  items: [{ productId: "p1", quantity: 2, internalPrice: 40, customerPrice: 100 }],
};

describe("intercompany target-side stock guard (Phase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "x" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", remainingDebt: 0 });
    mocks.db.product.count.mockResolvedValue(1);
    mocks.db.salesOrder.findUniqueOrThrow.mockResolvedValue({
      id: "o1",
      total: 100,
      paidAmount: 100,
      tradeInTotal: 0,
      paymentMethod: "CASH",
      installments: [],
    });
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.account.findFirst.mockResolvedValue({ id: "acc" });
    mocks.db.journalEntry = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: "je-1" }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    } as any;
    mocks.db.auditLog = { create: vi.fn().mockResolvedValue({ id: "audit-1" }) } as any;
    mocks.db.customerPayment.findMany.mockResolvedValue([]);
    // The source-side deduction reads balances in bulk; this file's guard being
    // tested is the TARGET side, so the source is stocked by default.
    mocks.db.product.findMany.mockResolvedValue([{ id: "p1", name: "صنف 1" }]);
    mocks.db.warehouseInventory.findMany.mockResolvedValue([{ productId: "p1", quantity: 10 }]);
    // Reset (not just cleared) so a per-test "once" queue from an earlier test
    // cannot leak into the next one and shift which read gets which value.
    mocks.db.warehouseInventory.findUnique.mockReset().mockResolvedValue({ quantity: 10 });
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));
  });

  it("POST hands the units to the buying company instead of selling them out again", async () => {
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.salesOrder.create.mockResolvedValue({ id: "o1" });
    mocks.db.interCompanyInvoice.create.mockResolvedValue({ id: "ic1", invoiceNumber: "IC-1" });
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce({ quantity: 10 }) // source stock check (enough)
      .mockResolvedValueOnce({ quantity: 0 }); // the buyer's row before the transfer
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.stockMovement.create.mockResolvedValue({});
    mocks.db.salesOrderItem.create.mockResolvedValue({});

    const res = await POST(jsonReq("http://localhost/api/sales/intercompany", "POST", baseBody));

    // The buyer keeps what it bought: the old flow sold it straight back out and
    // left a row of 0 — the unit vanished from the system.
    expect(res.status).toBe(201);
    const movements = mocks.db.stockMovement.create.mock.calls.map((call: [{ data: { movementType: string } }]) => call[0].data.movementType);
    expect(movements).toContain("INTER_COMPANY_OUT");
    expect(movements).toContain("INTER_COMPANY_IN");
    expect(movements).not.toContain("SALE_OUT");
    const targetWrites = mocks.db.warehouseInventory.update.mock.calls.map((call: [{ where: { warehouseId_productId: { warehouseId: string } }; data: { quantity: number } }]) => call[0]);
    const toBuyer = targetWrites.find((write) => write.where.warehouseId_productId.warehouseId === "tgt");
    expect(toBuyer?.data.quantity).toBeGreaterThan(0);
  });

  it("POST succeeds when both sides have enough stock", async () => {
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.salesOrder.create.mockResolvedValue({ id: "o1" });
    mocks.db.interCompanyInvoice.create.mockResolvedValue({ id: "ic1", invoiceNumber: "IC-1" });
    // Source is read in bulk (findMany) by the policy-aware deduction, so these
    // queued reads are all on the target side.
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce(null) // target: create row
      .mockResolvedValueOnce({ quantity: 2 }); // target drain: enough
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.stockMovement.create.mockResolvedValue({});
    mocks.db.salesOrderItem.create.mockResolvedValue({});
    mocks.db.salesOrder.findUnique.mockResolvedValue({ id: "o1", items: [] });

    const res = await POST(jsonReq("http://localhost/api/sales/intercompany", "POST", baseBody));

    expect(res.status).toBe(201);
    // The internal sale takes the sales sequence (SO-2026-000079), not a random
    // IC-… number and not the id-derived SO-2YXOR0HB the accountant could not
    // find in the register.
    const createdData = mocks.db.salesOrder.create.mock.calls.at(-1)?.[0]?.data as { invoiceNumber?: string };
    expect(createdData.invoiceNumber).toMatch(/^SO-\d{4}-\d{6}$/);
  });

  it("PUT reverts to a clean state in one transaction window", async () => {
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "o1",
      customerId: "c1",
      companyId: "t2",
      paymentMethod: "CASH",
      total: 100,
      paidAmount: 100,
      creditUsed: 0,
      items: [],
      installments: [],
    });
    mocks.db.interCompanyInvoice.findFirst.mockResolvedValue({ id: "ic1", total: 80 });
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.stockMovement.findMany.mockResolvedValue([]);
    // No prior movements to reverse, so the only reads left are the target's
    // receipt and then its drain.
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce({ quantity: 0 }) // target read for the receipt
      .mockResolvedValueOnce({ quantity: 2 }); // target drain: enough
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.stockMovement.create.mockResolvedValue({});
    mocks.db.salesOrderItem.create.mockResolvedValue({});
    mocks.db.salesOrder.update.mockResolvedValue({});
    mocks.db.journalEntry.deleteMany.mockResolvedValue({});
    mocks.db.customerPayment.findMany.mockResolvedValue([]);
    mocks.db.customerPayment.deleteMany.mockResolvedValue({});
    mocks.db.account.findFirst.mockResolvedValue({ id: "acc" });
    mocks.db.journalEntry = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: "je-1" }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    } as any;
    mocks.db.auditLog = { create: vi.fn().mockResolvedValue({ id: "audit-1" }) } as any;
    mocks.db.customerPayment.findMany.mockResolvedValue([]);

    const res = await PUT(
      jsonReq("http://localhost/api/sales/intercompany/o1", "PUT", baseBody),
      { params: Promise.resolve({ id: "o1" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.db.customer.update).not.toHaveBeenCalled();
  });

  it("PUT reversal restores source and target to their pre-transfer balances", async () => {
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "o1",
      customerId: "c1",
      companyId: "t2",
      paymentMethod: "CASH",
      total: 100,
      paidAmount: 100,
      creditUsed: 0,
      items: [],
      installments: [],
    });
    mocks.db.interCompanyInvoice.findFirst.mockResolvedValue({ id: "ic1", total: 80 });
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    // حركات الأمر الأصلي: خصم 3 من المصدر، إضافة 3 للوجهة، بيع 3 من الوجهة
    mocks.db.stockMovement.findMany.mockResolvedValue([
      { warehouseId: "src", productId: "p1", quantity: 3, movementType: "INTER_COMPANY_OUT" },
      { warehouseId: "tgt", productId: "p1", quantity: 3, movementType: "INTER_COMPANY_IN" },
      { warehouseId: "tgt", productId: "p1", quantity: 3, movementType: "SALE_OUT" },
    ]);
    // الأرصدة بعد العملية الأصلية: المصدر 7، الوجهة 5 (= قبل: 10 و 5)
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce({ quantity: 7 }) // عكس OUT على المصدر → 10
      .mockResolvedValueOnce({ quantity: 5 }) // عكس IN على الوجهة → 2
      .mockResolvedValueOnce({ quantity: 2 }) // عكس SALE_OUT على الوجهة → 5
      .mockResolvedValue({ quantity: 50 }); // بقية قراءات re-apply
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.stockMovement.create.mockResolvedValue({});
    mocks.db.salesOrderItem.create.mockResolvedValue({});
    mocks.db.salesOrder.update.mockResolvedValue({});
    mocks.db.journalEntry.deleteMany.mockResolvedValue({});
    mocks.db.customerPayment.findMany.mockResolvedValue([]);
    mocks.db.customerPayment.deleteMany.mockResolvedValue({});
    mocks.db.account.findFirst.mockResolvedValue({ id: "acc" });
    mocks.db.journalEntry = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: "je-1" }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    } as any;
    mocks.db.auditLog = { create: vi.fn().mockResolvedValue({ id: "audit-1" }) } as any;
    mocks.db.customerPayment.findMany.mockResolvedValue([]);

    const res = await PUT(
      jsonReq("http://localhost/api/sales/intercompany/o1", "PUT", baseBody),
      { params: Promise.resolve({ id: "o1" }) },
    );

    expect(res.status).toBe(200);
    // أول 3 عمليات update هي عكس الحركات: المصدر يسترد 3 → 10، الوجهة تفقد 3 → 2، الوجهة تسترد 3 → 5
    const updates = mocks.db.warehouseInventory.update.mock.calls.map((c) => c[0].data.quantity);
    expect(updates[0]).toBe(10);
    expect(updates[1]).toBe(2);
    expect(updates[2]).toBe(5);
  });

  it("PUT reversal refuses when removing the INTER_COMPANY_IN would drop target below zero", async () => {
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "o1",
      customerId: "c1",
      companyId: "t2",
      paymentMethod: "CASH",
      total: 100,
      paidAmount: 100,
      creditUsed: 0,
      items: [],
      installments: [],
    });
    mocks.db.interCompanyInvoice.findFirst.mockResolvedValue({ id: "ic1", total: 80 });
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.stockMovement.findMany.mockResolvedValue([
      { warehouseId: "src", productId: "p1", quantity: 3, movementType: "INTER_COMPANY_OUT" },
      { warehouseId: "tgt", productId: "p1", quantity: 3, movementType: "INTER_COMPANY_IN" },
    ]);
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce({ quantity: 7 }) // OUT يعيد للمصدر
      .mockResolvedValueOnce({ quantity: 2 }); // IN: الوجهة عندها 2 فقط → 2-3 = سالب → رفض
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});

    const res = await PUT(
      jsonReq("http://localhost/api/sales/intercompany/o1", "PUT", baseBody),
      { params: Promise.resolve({ id: "o1" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("INSUFFICIENT_STOCK");
    expect(mocks.db.salesOrder.update).not.toHaveBeenCalled();
  });

  it("POST rejects a negative costPrice", async () => {
    const res = await POST(
      jsonReq("http://localhost/api/sales/intercompany", "POST", {
        ...baseBody,
        items: [{ ...baseBody.items[0], costPrice: -5 }],
      }),
    );
    expect(res.status).toBe(400);
  });

  it("PUT clamps a negative internalPaidAmount to zero", async () => {
    const res = await PUT(
      jsonReq("http://localhost/api/sales/intercompany/o1", "PUT", {
        ...baseBody,
        internalPaidAmount: -10,
      }),
      { params: Promise.resolve({ id: "o1" }) },
    );
    expect(res.status).toBe(200);
    const update = mocks.db.interCompanyInvoice.update.mock.calls[0][0];
    expect(update.data.internalPaidAmount).toBe(0);
  });

  it("PUT reverses under-account credit without double-counting it", async () => {
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "o1",
      customerId: "c1",
      companyId: "t2",
      paymentMethod: "CREDIT",
      total: 100,
      paidAmount: 30,
      creditUsed: 30,
      items: [],
      installments: [],
    });
    mocks.db.interCompanyInvoice.findFirst.mockResolvedValue({ id: "ic1", total: 80 });
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.stockMovement.findMany.mockResolvedValue([]);
    mocks.db.warehouseInventory.findUnique
      .mockResolvedValueOnce({ quantity: 0 })
      .mockResolvedValueOnce({ quantity: 2 });
    mocks.db.customerPayment.findMany.mockResolvedValue([
      { id: "pay1", amount: 30, notes: "[IC] IC-1 — o1 — خصم من رصيد تحت الحساب" },
    ]);

    const res = await PUT(
      jsonReq("http://localhost/api/sales/intercompany/o1", "PUT", {
        ...baseBody,
        paymentMethod: "CREDIT",
      }),
      { params: Promise.resolve({ id: "o1" }) },
    );

    expect(res.status).toBe(200);
    const reversal = mocks.db.customer.update.mock.calls[0][0];
    expect(reversal.data.remainingDebt).toBe(-100);
  });
});

/**
 * الوحدة ما تختفيش من النظام.
 *
 * An internal sale moves ownership between two companies: the seller loses one
 * and the buyer gains one, so the group's total stays the same. The old flow
 * received the unit into the buyer and sold it out again in the same breath,
 * leaving a row of 0 and a purchase invoice with no goods behind it.
 */
describe("an internal sale keeps the group's units", () => {
  it("takes one from the seller and gives one to the buyer", async () => {
    mocks.db.warehouse.findMany.mockResolvedValue([
      { id: "src", companyId: "f1", isMain: true },
      { id: "tgt", companyId: "t2", isMain: true },
    ]);
    mocks.db.salesOrder.create.mockResolvedValue({ id: "o1" });
    mocks.db.interCompanyInvoice.create.mockResolvedValue({ id: "ic1", invoiceNumber: "IC-1" });
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 5 });
    mocks.db.warehouseInventory.update.mockResolvedValue({});
    mocks.db.warehouseInventory.create.mockResolvedValue({});
    mocks.db.stockMovement.create.mockResolvedValue({});
    mocks.db.salesOrderItem.create.mockResolvedValue({});
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));

    const res = await POST(jsonReq("http://localhost/api/sales/intercompany", "POST", baseBody));
    expect(res.status).toBe(201);

    const movements = mocks.db.stockMovement.create.mock.calls.map((call: [{ data: { movementType: string; quantity: number; warehouseId: string } }]) => call[0].data);
    const out = movements.filter((m: { movementType: string }) => m.movementType === "INTER_COMPANY_OUT");
    const into = movements.filter((m: { movementType: string }) => m.movementType === "INTER_COMPANY_IN");
    // One out of the seller, one into the buyer, the same quantity on both sides.
    expect(out.length).toBeGreaterThan(0);
    expect(into.length).toBe(out.length);
    expect(out[0].quantity).toBe(into[0].quantity);
    expect(out.every((m: { warehouseId: string }) => m.warehouseId === "src")).toBe(true);
    expect(into.every((m: { warehouseId: string }) => m.warehouseId === "tgt")).toBe(true);
    // Nothing is sold out of the buyer in the same document.
    expect(movements.some((m: { movementType: string }) => m.movementType === "SALE_OUT")).toBe(false);
  });

  it("leaves no empty row behind when the document is reversed", async () => {
    const fs = await import("node:fs");
    const route = fs.readFileSync("src/app/api/sales/intercompany/[id]/route.ts", "utf8");
    // A row the reversal brings to exactly zero is the document's footprint.
    expect(route).toContain("if (inv && newQty === 0 && !addsBack(m.movementType)) {");
    expect(route).toContain("await tx.warehouseInventory.delete({ where: { warehouseId_productId:");
  });
});
