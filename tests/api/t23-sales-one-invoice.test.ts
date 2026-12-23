import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One invoice per attempt (ت23).
 *
 * The sales form can send the same invoice twice: a double click, a retried
 * request, two operators on the same form. Every attempt carries a
 * clientRequestId, and the server answers a repeat with the invoice it already
 * made. These tests fire two identical requests and count what reached the
 * database: one invoice, one stock movement, one debt.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    warehouse: { findUnique: vi.fn() },
    salesOrder: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    salesOrderItem: { create: vi.fn() },
    stockMovement: { create: vi.fn() },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customerPayment: { create: vi.fn() },
    journalEntry: { count: vi.fn(), create: vi.fn() },
  };
  const db = {
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn() },
    product: { count: vi.fn(), findMany: vi.fn() },
    warehouse: { findFirst: vi.fn(), findMany: vi.fn() },
    salesOrder: { findFirst: vi.fn(), findUnique: vi.fn() },
  };
  return {
    tx,
    db,
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    auditTransaction: vi.fn(),
    claimAudit: vi.fn(),
    recordAudit: vi.fn(),
    nextDocumentNumber: vi.fn(),
    deductStockForSale: vi.fn(),
    getInventoryPolicy: vi.fn(),
    buildSaleJournalLines: vi.fn(),
    postJournalEntry: vi.fn(),
    postSaleReceiptToTreasury: vi.fn(),
    recalculatePaymentStatus: vi.fn(),
    createTradeInItems: vi.fn(),
    getGlobalVatRate: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  claimAudit: mocks.claimAudit,
  recordAudit: mocks.recordAudit,
}));
vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: mocks.nextDocumentNumber }));
vi.mock("@/lib/services/inventory/inventory-settings-service", () => ({
  getInventoryPolicy: mocks.getInventoryPolicy,
}));
vi.mock("@/lib/stock-movement-helper", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stock-movement-helper")>();
  return { ...actual, deductStockForSale: mocks.deductStockForSale };
});
vi.mock("@/lib/sales-journal", () => ({ buildSaleJournalLines: mocks.buildSaleJournalLines }));
vi.mock("@/lib/accounting/journal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/accounting/journal")>();
  return { ...actual, postJournalEntry: mocks.postJournalEntry };
});
vi.mock("@/lib/sales-treasury", () => ({ postSaleReceiptToTreasury: mocks.postSaleReceiptToTreasury }));
vi.mock("@/lib/payment-status", () => ({ recalculatePaymentStatus: mocks.recalculatePaymentStatus }));
vi.mock("@/lib/trade-in-items", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/trade-in-items")>();
  return { ...actual, createTradeInItems: mocks.createTradeInItems };
});
vi.mock("@/lib/vat-settings", () => ({ getGlobalVatRate: mocks.getGlobalVatRate }));

import { POST } from "@/app/api/sales/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };

const saleBody = (clientRequestId: string) => ({
  companyId: "co1",
  customerId: "c1",
  orderType: "SPARE_PART_SALE",
  paymentMethod: "CREDIT",
  orderDate: "2026-12-23",
  clientRequestId,
  items: [{ productId: "p1", quantity: 2, unitPrice: 500 }],
});

const post = (body: object) =>
  POST(
    new Request("http://localhost/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("ت23 — a repeated sale request makes one invoice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAuth.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", remainingDebt: 0 });
    mocks.db.product.count.mockResolvedValue(1);
    mocks.db.product.findMany.mockResolvedValue([{ id: "p1", purchasePrice: 300 }]);
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1" });
    mocks.db.warehouse.findMany.mockResolvedValue([{ id: "w1" }]);
    mocks.nextDocumentNumber.mockResolvedValue("INV-1");
    mocks.getInventoryPolicy.mockResolvedValue({ allowNegative: false });
    mocks.deductStockForSale.mockResolvedValue([]);
    mocks.buildSaleJournalLines.mockResolvedValue([]);
    mocks.postJournalEntry.mockResolvedValue(undefined);
    mocks.postSaleReceiptToTreasury.mockResolvedValue(undefined);
    mocks.recalculatePaymentStatus.mockResolvedValue(undefined);
    mocks.createTradeInItems.mockResolvedValue(0);
    mocks.recordAudit.mockResolvedValue(undefined);
    mocks.getGlobalVatRate.mockResolvedValue(0);
    mocks.tx.journalEntry.count.mockResolvedValue(0);
    mocks.tx.customer.update.mockResolvedValue({});
    mocks.tx.customerLedger.upsert.mockResolvedValue({});
    mocks.tx.salesOrderItem.create.mockResolvedValue({});
    mocks.tx.stockMovement.create.mockResolvedValue({});
    mocks.tx.salesOrder.update.mockResolvedValue({});
    mocks.tx.customerPayment.create.mockResolvedValue({});
    mocks.tx.salesOrder.create.mockImplementation(async ({ data }: { data: { invoiceNumber: string } }) => ({
      id: "o1",
      invoiceNumber: data.invoiceNumber,
      total: 1000,
      paidAmount: 0,
      tradeInTotal: 0,
    }));
    mocks.tx.salesOrder.findUnique.mockResolvedValue({ id: "o1", invoiceNumber: "INV-1" });
    // The transaction runs its callback against the tx mock, so the writes the
    // route makes are the writes this test counts.
    mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  });

  it("answers the second identical request with the first invoice and writes nothing again", async () => {
    // First request: nothing with that id exists yet.
    mocks.db.salesOrder.findFirst.mockResolvedValueOnce(null);
    // Second request finds the invoice the first one made.
    mocks.db.salesOrder.findFirst.mockResolvedValueOnce({ id: "o1", invoiceNumber: "INV-1" });

    const first = await post(saleBody("req-1"));
    const second = await post(saleBody("req-1"));

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.id).toBe("o1");
    expect(secondBody.duplicateRequest).toBe(true);

    expect(mocks.tx.salesOrder.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.customerLedger.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.auditTransaction).toHaveBeenCalledTimes(1);
  });

  it("when both requests pass the check and race to insert, the loser answers with the winner's invoice", async () => {
    // Both requests look first and both see nothing: this is the real race.
    mocks.db.salesOrder.findFirst.mockResolvedValue(null);
    // The unique index lets one insert through; the second gets P2002.
    let inserts = 0;
    mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => {
      inserts += 1;
      if (inserts === 2) {
        const raced = new Error("Unique constraint failed") as Error & { code: string };
        raced.code = "P2002";
        throw raced;
      }
      return fn(mocks.tx);
    });
    // The catch path reads the invoice the winner created.
    mocks.db.salesOrder.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: "o1", invoiceNumber: "INV-1" });

    const [first, second] = await Promise.all([post(saleBody("req-race")), post(saleBody("req-race"))]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 201]);
    const duplicate = first.status === 200 ? await first.json() : await second.json();
    expect(duplicate.duplicateRequest).toBe(true);
    expect(duplicate.id).toBe("o1");

    // One transaction committed: one invoice, one stock movement, one debt.
    expect(mocks.tx.salesOrder.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.customerLedger.upsert).toHaveBeenCalledTimes(1);
  });

  it("a request with no client id behaves as before: no lookup, no dedupe", async () => {
    const body = saleBody("x");
    delete (body as { clientRequestId?: string }).clientRequestId;

    const res = await post(body);

    expect(res.status).toBe(201);
    expect(mocks.db.salesOrder.findFirst).not.toHaveBeenCalled();
    expect(mocks.tx.salesOrder.create).toHaveBeenCalledTimes(1);
  });
});
