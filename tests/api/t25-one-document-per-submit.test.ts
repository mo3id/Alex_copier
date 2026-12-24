import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ت25 — one document per save attempt.
 *
 * Expenses, returns and settlements had no idempotency key: two identical
 * submits made two documents, and for an expense that meant the money left the
 * treasury twice. Each request now carries a clientRequestId, the first row
 * stores it under a unique key per company, and a repeat answers with the
 * document already made.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    expense: { create: vi.fn() },
    returnTransaction: { create: vi.fn(), findMany: vi.fn() },
    settlement: { create: vi.fn(), update: vi.fn() },
    treasury: { findUnique: vi.fn(), update: vi.fn() },
    journalEntry: { count: vi.fn(), create: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    supplier: { findUnique: vi.fn(), update: vi.fn() },
    warehouseInventory: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn() },
    auditLog: { create: vi.fn() },
    account: { findFirst: vi.fn() },
    customerLedger: { upsert: vi.fn() },
  };
  const db = {
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    product: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    investor: { findUnique: vi.fn() },
    expense: { findMany: vi.fn() },
    expenseCategory: { findMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    settlement: { findFirst: vi.fn() },
    salesOrder: { findUnique: vi.fn() },
    purchaseOrder: { findUnique: vi.fn() },
    $transaction: vi.fn(),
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
    postTreasuryTransaction: vi.fn(),
    ensureDefaultTreasury: vi.fn(),
    validateTreasuryForCompany: vi.fn(),
    postJournalEntry: vi.fn(),
    resolveAccountId: vi.fn(),
    notifySettlementPendingVerification: vi.fn(),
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
vi.mock("@/lib/treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/treasury")>();
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    ensureDefaultTreasury: mocks.ensureDefaultTreasury,
    validateTreasuryForCompany: mocks.validateTreasuryForCompany,
  };
});
vi.mock("@/lib/accounting/journal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/accounting/journal")>();
  return { ...actual, postJournalEntry: mocks.postJournalEntry, resolveAccountId: mocks.resolveAccountId };
});
vi.mock("@/lib/notifications", () => ({ notifySettlementPendingVerification: mocks.notifySettlementPendingVerification }));

import { POST as postExpenseBatch } from "@/app/api/expenses/batch/route";
import { POST as postReturn } from "@/app/api/returns/route";
import { POST as postSettlement } from "@/app/api/settlements/route";

const gm = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const post = (path: string, body: object, handler: (req: Request) => Promise<Response>) =>
  handler(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const expenseBody = (clientRequestId: string) => ({
  companyId: "co1",
  treasuryId: "t1",
  clientRequestId,
  items: [{ category: "تشغيل", description: "تيست 1 مصروف", amount: 100 }],
});

describe("ت25 — المصروف: طلبين متزامنين بيعملوا مصروف واحد وإذن صرف واحد", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAuth.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.expenseCategory.findMany.mockResolvedValue([]);
    mocks.db.expense.findMany.mockResolvedValue([]);
    mocks.validateTreasuryForCompany.mockResolvedValue("t1");
    mocks.ensureDefaultTreasury.mockResolvedValue({ id: "t1" });
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tt1" });
    mocks.tx.expense.create.mockResolvedValue({ id: "e1", amount: 100, description: "تيست 1 مصروف" });
    mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  });

  it("answers the second identical submit with the first expense and pays out once", async () => {
    mocks.db.expense.findMany
      .mockResolvedValueOnce([]) // first request: nothing with that id yet
      .mockResolvedValueOnce([{ id: "e1", amount: 100 }]); // second request finds it

    const first = await post("/api/expenses/batch", expenseBody("exp-1"), postExpenseBatch);
    const second = await post("/api/expenses/batch", expenseBody("exp-1"), postExpenseBatch);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.duplicateRequest).toBe(true);
    expect(secondBody.count).toBe(1);

    // The books: one expense, one voucher, one entry.
    expect(mocks.tx.expense.create).toHaveBeenCalledTimes(1);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.auditTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("ت25 — المرتجع: طلبين متزامنين بيعملوا مرتجع واحد", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAuth.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1" });
    mocks.db.product.findMany.mockResolvedValue([{ id: "p1" }]);
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.salesOrder.findUnique.mockResolvedValue({
      id: "so1",
      customerId: "c1",
      companyId: "co1",
      total: 200,
      taxRate: 0,
      isTaxInvoice: false,
      items: [{ id: "soi1", productId: "p1", quantity: 2, unitPrice: 100, discount: 0 }],
      returns: [],
    });
    mocks.nextDocumentNumber.mockResolvedValue("RET-1");
    mocks.tx.returnTransaction.create.mockResolvedValue({ id: "r1" });
    // The creation reads its rows back inside the same transaction, so the fake
    // transaction is the one that answers the read.
    mocks.tx.returnTransaction.findMany.mockResolvedValue([{ id: "r1", product: { id: "p1" } }]);
    mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  });

  it("records one return for a repeated submit", async () => {
    mocks.db.returnTransaction.findMany
      .mockResolvedValueOnce([]) // the check: nothing yet
      .mockResolvedValueOnce([{ id: "r1" }]) // the second submit finds the return
      .mockResolvedValue([{ id: "r1", product: { id: "p1" } }]); // the read-back after creating

    const body = {
      companyId: "co1",
      type: "SALE_RETURN",
      customerId: "c1",
      salesOrderId: "so1",
      clientRequestId: "ret-1",
      reason: "تيست 1 مرتجع",
      items: [{ productId: "p1", quantity: 1, unitPrice: 100 }],
    };

    const first = await post("/api/returns", body, postReturn);
    const second = await post("/api/returns", body, postReturn);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.duplicateRequest).toBe(true);
    expect(secondBody.id).toBe("r1");

    expect(mocks.tx.returnTransaction.create).toHaveBeenCalledTimes(1);
    expect(mocks.auditTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("ت25 — التسوية: طلبين متزامنين بيعملوا تسوية واحدة", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAuth.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.user.findUnique.mockResolvedValue({ id: "u1", name: "مدير" });
    mocks.db.settlement.findFirst.mockResolvedValue(null);
    mocks.nextDocumentNumber.mockResolvedValue("SET-1");
    mocks.tx.settlement.create.mockResolvedValue({ id: "s1", amount: 100, settlementNumber: "SET-1" });
    mocks.tx.account.findFirst.mockResolvedValue({ id: "acc-1" });
    mocks.tx.settlement.update.mockResolvedValue({ id: "s1", amount: 100, settlementNumber: "SET-1" });
    mocks.tx.customerLedger.upsert.mockResolvedValue({});
    mocks.notifySettlementPendingVerification.mockResolvedValue(undefined);
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tt1" });
    mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  });

  it("records one settlement for a repeated submit", async () => {
    mocks.db.settlement.findFirst
      .mockResolvedValueOnce(null) // first submit: nothing yet
      .mockResolvedValueOnce({ id: "s1", settlementNumber: "SET-1" }); // second finds it

    const body = {
      companyId: "co1",
      amount: 100,
      paymentMethod: "CASH",
      reason: "تيست 1 تسوية",
      clientRequestId: "set-1",
    };

    const first = await post("/api/settlements", body, postSettlement);
    const second = await post("/api/settlements", body, postSettlement);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.duplicateRequest).toBe(true);
    expect(secondBody.id).toBe("s1");

    expect(mocks.tx.settlement.create).toHaveBeenCalledTimes(1);
    expect(mocks.auditTransaction).toHaveBeenCalledTimes(1);
  });
});
