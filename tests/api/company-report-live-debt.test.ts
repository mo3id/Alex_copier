import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    company: { findUnique: vi.fn() },
    salesOrder: { findMany: vi.fn() },
    purchaseOrder: { findMany: vi.fn() },
    expense: { findMany: vi.fn() },
    settlement: { findMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    // The HR section of the report reads the payroll and the staff ledgers.
    payrollRun: { findMany: vi.fn().mockResolvedValue([]) },
    employeeAdvance: { findMany: vi.fn().mockResolvedValue([]) },
    employeeLoan: { findMany: vi.fn().mockResolvedValue([]) },
    employeeBonus: { findMany: vi.fn().mockResolvedValue([]) },
    employeePenalty: { findMany: vi.fn().mockResolvedValue([]) },
    employee: { count: vi.fn().mockResolvedValue(0) },
    account: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    // The cash position reads the treasury vouchers now.
    treasury: { findMany: vi.fn().mockResolvedValue([{ id: "t1", name: "خزينة", code: "T1", type: "CASH", currentBalance: 0, companyId: "c1" }]) },
    treasuryTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    journalEntryItem: { aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }) },
  };
  return { requireAuth: vi.fn(), db };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  // 1.7: this report is reachable by "reports" or "companies"; these tests
  // cover the arithmetic, not the permission table.
  requirePageAccess: vi.fn(async () => mocks.requireAuth()),
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: vi.fn(async () => mocks.requireAuth()),
  requireAnyAction: vi.fn(async () => mocks.requireAuth()),
  requireAnyPage: vi.fn(async () => mocks.requireAuth()),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { GET } from "@/app/api/companies/[id]/report/route";

const company = { id: "c1", name: "alex-copier", nameAr: "اليكس كوبير" };

const creditOrder = (
  id: string,
  customerId: string,
  total: number,
  paidAmount: number,
  orderDate: string,
) => ({
  id,
  companyId: "c1",
  customerId,
  orderType: "SALE",
  status: "CONFIRMED",
  total,
  discount: 0,
  discountType: "FIXED",
  taxRate: 0,
  isTaxInvoice: false,
  paymentMethod: "CREDIT",
  paymentStatus: "PENDING",
  paidAmount,
  tradeInTotal: 0,
  notes: null,
  orderDate: new Date(orderDate),
  createdAt: new Date(orderDate),
  updatedAt: new Date(orderDate),
  items: [],
  customer: { id: customerId, name: "عميل " + customerId, phone: "0100000000" },
});

const emptyCollections = () => ({
  purchaseOrder: { findMany: vi.fn().mockResolvedValue([]) },
  expense: { findMany: vi.fn().mockResolvedValue([]) },
  settlement: { findMany: vi.fn().mockResolvedValue([]) },
  returnTransaction: { findMany: vi.fn().mockResolvedValue([]) },
});

const req = () => new Request("http://localhost/api/companies/c1/report");

describe("GET /api/companies/[id]/report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.db.company.findUnique.mockResolvedValue(company);
    // Cleared per test: a voucher set in one test must not leak into the next.
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([]);
  });

  it("drops a fully-paid credit customer from customerDebt and marks order PAID", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([
      creditOrder("o1", "custA", 1000, 1000, "2026-08-10T10:00:00.000Z"),
    ]);
    Object.assign(mocks.db, {
      purchaseOrder: emptyCollections().purchaseOrder,
      expense: emptyCollections().expense,
      settlement: emptyCollections().settlement,
      returnTransaction: emptyCollections().returnTransaction,
    });

    const res = await GET(req(), { params: Promise.resolve({ id: "c1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.customerDebt.total).toBe(0);
    expect(body.customerDebt.details).toEqual([]);
    expect(body.sales.orders[0].paymentStatus).toBe("PAID");
    expect(body.sales.orders[0].paidAmount).toBe(1000);
    // The cash position counts the money that actually moved through the
    // treasury: the collection voucher for this invoice, not the invoice total.
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([
      { direction: "IN", amount: 1000, voucherType: "RECEIPT", partyType: "CUSTOMER", expenseId: null, supplierPaymentId: null, settlementId: null, advanceId: null, loanId: null, employeePaymentKind: null, transferGroupId: null },
    ]);
    const withCash = await (await GET(req(), { params: Promise.resolve({ id: "c1" }) })).json();
    expect(withCash.cashPosition.cashFromSales).toBe(1000);
  });

  it("keeps a partially-paid credit customer in customerDebt with live PARTIAL status", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([
      creditOrder("o1", "custA", 2800, 1900, "2026-08-10T10:00:00.000Z"),
    ]);
    Object.assign(mocks.db, {
      purchaseOrder: emptyCollections().purchaseOrder,
      expense: emptyCollections().expense,
      settlement: emptyCollections().settlement,
      returnTransaction: emptyCollections().returnTransaction,
    });

    const res = await GET(req(), { params: Promise.resolve({ id: "c1" }) });
    const body = await res.json();

    expect(body.customerDebt.total).toBe(900);
    expect(body.customerDebt.details).toEqual([
      expect.objectContaining({ customerId: "custA", balance: 900 }),
    ]);
    expect(body.sales.orders[0].paymentStatus).toBe("PARTIAL");
    expect(body.sales.orders[0].paidAmount).toBe(1900);
  });

  it("shows an unpaid credit order as PENDING with the full amount in customerDebt", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([
      creditOrder("o1", "custA", 5000, 0, "2026-08-10T10:00:00.000Z"),
    ]);
    Object.assign(mocks.db, {
      purchaseOrder: emptyCollections().purchaseOrder,
      expense: emptyCollections().expense,
      settlement: emptyCollections().settlement,
      returnTransaction: emptyCollections().returnTransaction,
    });

    const res = await GET(req(), { params: Promise.resolve({ id: "c1" }) });
    const body = await res.json();

    expect(body.customerDebt.total).toBe(5000);
    expect(body.sales.orders[0].paymentStatus).toBe("PENDING");
    expect(body.cashPosition.cashFromSales).toBe(0);
  });

  it("counts all sales orders for a company regardless of their status (sales are saved immediately as the normal state of a sale)", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([
      creditOrder("o1", "custA", 5000, 5000, "2026-08-10T10:00:00.000Z"),
    ]);
    Object.assign(mocks.db, {
      purchaseOrder: emptyCollections().purchaseOrder,
      expense: emptyCollections().expense,
      settlement: emptyCollections().settlement,
      returnTransaction: emptyCollections().returnTransaction,
    });

    const res = await GET(req(), { params: Promise.resolve({ id: "c1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();

    // The query must NOT filter by order status, otherwise newly created sales
    // (saved straight to CONFIRMED) would vanish from the report while still
    // counted on the company card.
    const where = mocks.db.salesOrder.findMany.mock.calls[0][0].where;
    expect(where.status).toBeUndefined();

    expect(body.sales.total).toBe(5000);
    expect(body.customerDebt.total).toBe(0);
  });

  it("counts purchase shipping once in cost of goods and keeps operating expenses separate", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([]);
    mocks.db.purchaseOrder.findMany.mockResolvedValue([
      { id: "p1", status: "RECEIVED", total: 100, shippingCost: 12, paidAmount: 112, orderDate: new Date("2026-08-10T10:00:00Z"), items: [], supplier: null },
    ]);
    mocks.db.expense.findMany.mockResolvedValue([
      { id: "e1", amount: 9, category: "Rent", date: new Date("2026-08-10T10:00:00Z") },
    ]);
    mocks.db.settlement.findMany.mockResolvedValue([]);
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);

    const res = await GET(req(), { params: Promise.resolve({ id: "c1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.incomeStatement.purchasesCost).toBe(100);
    expect(body.incomeStatement.purchaseShippingCost).toBe(12);
    expect(body.incomeStatement.expenses).toBe(9);
    expect(body.incomeStatement.netProfit).toBe(-121);
  });
});
