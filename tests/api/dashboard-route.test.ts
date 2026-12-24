import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";

const { requireAuth, db } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  db: {
    company: { findMany: vi.fn() },
    treasury: { findMany: vi.fn(), groupBy: vi.fn() },
    treasuryTransaction: { groupBy: vi.fn(), findMany: vi.fn() },
    customerLedger: { findMany: vi.fn() },
    customer: { findMany: vi.fn() },
    settlement: { aggregate: vi.fn(), findMany: vi.fn() },
    expense: { aggregate: vi.fn(), groupBy: vi.fn() },
    investor: { findMany: vi.fn(), groupBy: vi.fn() },
    contract: { count: vi.fn(), findMany: vi.fn() },
    machine: { groupBy: vi.fn() },
    serviceRequest: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
    visit: { count: vi.fn() },
    engineer: { findUnique: vi.fn() },
    returnTransaction: { groupBy: vi.fn(), findMany: vi.fn() },
    salesOrder: { findMany: vi.fn() },
    customerPayment: { findMany: vi.fn() },
    supplier: { count: vi.fn() },
    journalEntry: { count: vi.fn() },
    purchaseOrder: { aggregate: vi.fn() },
    supplierPayment: { aggregate: vi.fn() },
    payrollRun: { findMany: vi.fn(), groupBy: vi.fn(), aggregate: vi.fn() },
    employee: { count: vi.fn() },
    investorDistribution: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth,
  // These tests are about the payload, not the permission table: mirror
  // requireAuth so a signed-in user passes the page guard.
  requirePageAccess: vi.fn(async () => requireAuth()),
  requireAction: vi.fn(async () => requireAuth()),
  requireAnyAction: vi.fn(async () => requireAuth()),
  requireAnyPage: vi.fn(async () => requireAuth()),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: db,
}));

import { GET } from "@/app/api/dashboard/route";

const FIXED_NOW = new Date("2026-12-19T10:00:00.000Z");

function request(query = ""): Request {
  return new Request(`http://localhost/api/dashboard${query}`);
}

const RAW = {
  invoices: [
    { id: "inv-old", customerId: "cust1", orderDate: new Date("2026-09-01T00:00:00.000Z"), remaining: 40_000 },
    { id: "inv-new", customerId: "cust1", orderDate: new Date("2026-12-10T00:00:00.000Z"), remaining: 10_000 },
  ],
  sales: [{ companyId: "c1", total: 115_000, vat: 15_000, tradeInTotal: 0, orders: 2 }],
  costs: [{ companyId: "c1", cost: 40_000 }],
  stock: [{ companyId: "c1", value: 500_000, items: 120 }],
  dead: [{ companyId: "c1", value: 200_000, items: 30 }],
  health: [{ negative: 2, low: 7, negativeValue: -1_500 }],
  negativeValue: [{ value: -1_500 }],
};

/**
 * The route reads six different aggregates through $queryRaw. Each is matched
 * by a phrase only that query contains, so the stub stays honest about which
 * number lands where instead of returning the same array to every caller.
 */
function stubRaw() {
  db.$queryRaw.mockImplementation((strings: TemplateStringsArray) => {
    const sql = Array.isArray(strings) ? strings.join(" ? ") : "";
    if (sql.includes("NOT EXISTS")) return Promise.resolve(RAW.dead);
    if (sql.includes("FILTER (WHERE wi.quantity < 0)")) return Promise.resolve(RAW.health);
    if (sql.includes("wi.quantity < 0") && sql.includes('AS "value"')) return Promise.resolve(RAW.negativeValue);
    if (sql.includes('AS "month"') && sql.includes('AS "revenue"')) return Promise.resolve([]);
    if (sql.includes('AS "month"') && sql.includes('AS "cost"')) return Promise.resolve([]);
    // The cost a return reverses is read by its own query; no returns here.
    if (sql.includes("line_cost")) return Promise.resolve([]);
    if (sql.includes('AS "payable"')) return Promise.resolve([{ payable: 0 }]);
    if (sql.includes('AS "remaining"')) return Promise.resolve(RAW.invoices);
    if (sql.includes('AS "cost"')) return Promise.resolve(RAW.costs);
    if (sql.includes('AS "vat"')) return Promise.resolve(RAW.sales);
    return Promise.resolve(RAW.stock);
  });
}

function stubMoneyQueries() {
  db.company.findMany.mockResolvedValue([
    { id: "c1", name: "alex-copier", nameAr: "اليكس كوبير" },
    { id: "c2", name: "gulf-copier", nameAr: "الخليج كوبير" },
  ]);
  db.treasury.findMany.mockResolvedValue([
    {
      id: "t1",
      name: "خزينة الشركة",
      code: "CASH-1",
      type: "CASH",
      currentBalance: -20_000,
      companyId: "c1",
      company: { name: "alex-copier", nameAr: "اليكس كوبير" },
    },
    {
      id: "t2",
      name: "خزينة الخليج",
      code: "CASH-2",
      type: "CASH",
      currentBalance: 5_000,
      companyId: "c2",
      company: { name: "gulf-copier", nameAr: "الخليج كوبير" },
    },
  ]);
  // Called twice: the selected period, then today.
  // Every later call is the in/out flow breakdown by party type: none here.
  db.treasuryTransaction.groupBy.mockResolvedValue([]);
  // Receivables come from Customer.remainingDebt, the figure the balances screen
  // prints; the split is done by buildCustomerCompanyBalances over these rows.
  db.customer.findMany.mockResolvedValue([
    { id: "cust1", name: "مكتب النور", remainingDebt: 45_000, companyId: "c1", ledgers: [{ companyId: "c1" }] },
    { id: "cust2", name: "شركة مصر", remainingDebt: 5_000, companyId: "c1", ledgers: [{ companyId: "c1" }] },
  ]);
  db.settlement.aggregate.mockResolvedValue({ _sum: { amount: 0 }, _count: { _all: 0 } });
  // The company split reads the customer's movements; with none recorded, the
  // whole remainingDebt stays on the customer's own company, which is what the
  // balances screen shows for these two.
  db.salesOrder.findMany.mockResolvedValue([]);
  db.customerPayment.findMany.mockResolvedValue([]);
  db.settlement.findMany.mockResolvedValue([]);
  // The cash cards read live movements: the period first, then today. A
  // voucher and its reversal cancel each other, so no pair is modelled here.
  db.treasuryTransaction.findMany
    .mockResolvedValueOnce([
      { id: "t1", direction: "IN", amount: 30_000, reversedTransactionId: null },
      { id: "t2", direction: "OUT", amount: 50_000, reversedTransactionId: null },
    ])
    .mockResolvedValueOnce([
      { id: "t3", direction: "IN", amount: 1_000, reversedTransactionId: null },
    ]);
  db.treasuryTransaction.findMany.mockResolvedValue([]);
  db.returnTransaction.findMany.mockResolvedValue([]);
  db.treasury.groupBy.mockResolvedValue([{ companyId: "c1", _sum: { currentBalance: -20_000 } }]);
  db.investor.groupBy.mockResolvedValue([]);
  db.payrollRun.groupBy.mockResolvedValue([]);
  db.payrollRun.aggregate.mockResolvedValue({ _sum: { totalNet: 17_887.5 } });
  db.expense.groupBy.mockResolvedValue([]);
  db.expense.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  db.customerLedger.findMany.mockResolvedValue([
    {
      customerId: "cust1",
      companyId: "c1",
      balance: 45_000,
      customer: { name: "مكتب النور" },
      company: { name: "alex-copier", nameAr: "اليكس كوبير" },
    },
    {
      customerId: "cust2",
      companyId: "c1",
      balance: 5_000,
      customer: { name: "شركة مصر" },
      company: { name: "alex-copier", nameAr: "اليكس كوبير" },
    },
  ]);
  db.returnTransaction.groupBy.mockResolvedValue([
    { companyId: "c1", _sum: { total: 11_000, taxAmount: 1_000 } },
  ]);
  db.contract.count
    .mockResolvedValueOnce(247)
    .mockResolvedValueOnce(126)
    .mockResolvedValueOnce(42)
    .mockResolvedValueOnce(92);
  db.contract.findMany.mockResolvedValue([]);
  db.machine.groupBy.mockResolvedValue([
    { currentStatus: "RENTED", _count: { _all: 224 } },
    { currentStatus: "SOLD", _count: { _all: 2_118 } },
  ]);
  db.serviceRequest.count.mockResolvedValue(0);
  db.supplier.count.mockResolvedValue(19);
  db.journalEntry.count.mockResolvedValue(0);
  db.purchaseOrder.aggregate.mockResolvedValue({ _sum: { total: 80_000, shippingCost: 5_500 } });
  db.supplierPayment.aggregate.mockResolvedValue({ _sum: { amount: 87_500 } });
  db.payrollRun.findMany.mockResolvedValue([
    {
      status: "APPROVED",
      totalNet: 17_887.5,
      totalPaid: 0,
      disbursedAt: null,
      Period: { month: 11, year: 2026 },
    },
  ]);
  db.employee.count.mockResolvedValue(40);
  db.investor.findMany.mockResolvedValue([{ investedAmount: 2_500_000, isActive: true }]);
  db.investorDistribution.findMany.mockResolvedValue([]);
  stubRaw();
}

describe("GET /api/dashboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    vi.clearAllMocks();
    requireAuth.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects unauthenticated requests with 401 without touching the database", async () => {
    requireAuth.mockResolvedValue(null);

    const response = await GET(request());
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(body.error).not.toBe("Unauthorized");
    expect(db.company.findMany).not.toHaveBeenCalled();
  });

  it("answers the money questions: cash, debt, sales and margin, stock", async () => {
    stubMoneyQueries();

    const response = await GET(request("?period=month"));
    expect(response.status).toBe(200);
    const body = await response.json();

    // ── Cash ──
    expect(body.cash.total).toBe(-15_000);
    expect(body.cash.in).toBe(30_000);
    expect(body.cash.out).toBe(50_000);
    expect(body.cash.net).toBe(-20_000);
    expect(body.cash.todayIn).toBe(1_000);
    expect(body.cash.todayOut).toBe(0);
    expect(body.cash.negative).toEqual([{ id: "t1", name: "خزينة الشركة", balance: -20_000 }]);
    expect(body.cash.negativeTotal).toBe(-20_000);
    expect(body.cash.treasuries).toHaveLength(2);

    // ── Receivables: the ledger total, aged against the invoices ──
    expect(body.receivables.total).toBe(50_000);
    expect(body.receivables.customers).toBe(2);
    const buckets = Object.fromEntries(
      body.receivables.buckets.map((bucket: { key: string; amount: number }) => [bucket.key, bucket.amount]),
    );
    // cust1 owes 45,000: 40,000 on a September invoice, 5,000 on December's.
    // cust2 owes 5,000 with no invoice at all, so it has no age to report.
    expect(buckets["90+"]).toBe(40_000);
    expect(buckets["0-30"]).toBe(5_000);
    expect(buckets.no_invoice).toBe(5_000);
    expect(body.receivables.top[0]).toMatchObject({ customerId: "cust1", balance: 45_000, oldestDays: 109 });
    // The buckets must add up to the ledger, or the card contradicts itself.
    const bucketTotal = body.receivables.buckets.reduce(
      (sum: number, bucket: { amount: number }) => sum + bucket.amount,
      0,
    );
    expect(Math.round(bucketTotal * 100) / 100).toBe(body.receivables.total);

    // ── Sales: VAT out, returns out, margin against the cost of the items ──
    // 115,000 gross − 15,000 VAT − 10,000 net return = 90,000 revenue.
    expect(body.sales.revenue).toBe(90_000);
    expect(body.sales.cost).toBe(40_000);
    expect(body.sales.margin).toBe(50_000);
    expect(body.sales.marginPct).toBe(55.56);
    expect(body.sales.orders).toBe(2);

    // ── Stock ──
    expect(body.stock).toMatchObject({
      value: 500_000,
      deadValue: 200_000,
      deadItems: 30,
      low: 7,
      negative: 2,
      negativeValue: -1_500,
    });

    // ── Contracts: active means "not ended yet" ──
    expect(body.contracts).toMatchObject({
      active: 247,
      expiredButActive: 126,
      expiring30: 42,
      expiring60: 92,
    });
    expect(body.machines).toEqual({ RENTED: 224, SOLD: 2_118 });
  });

  it("orders alerts by risk first, then by the money at stake", async () => {
    stubMoneyQueries();

    const response = await GET(request());
    const body = await response.json();
    const kinds = body.alerts.map((alert: { kind: string }) => alert.kind);

    // Risk first, then the money: a box that is short outranks a dead shelf
    // whatever the shelf is worth, and within one risk the bigger sum wins.
    expect(kinds[0]).toBe("NEGATIVE_TREASURY");
    expect(kinds[1]).toBe("NEGATIVE_STOCK");
    expect(kinds[2]).toBe("OVERDUE_RECEIVABLES");
    expect(kinds.indexOf("DEAD_STOCK")).toBeGreaterThan(kinds.indexOf("OVERDUE_RECEIVABLES"));
    expect(kinds.indexOf("LOW_STOCK")).toBeGreaterThan(kinds.indexOf("CONTRACTS_EXPIRED"));

    const dead = body.alerts.find((alert: { kind: string }) => alert.kind === "DEAD_STOCK");
    expect(dead.amount).toBe(200_000);
    const treasury = body.alerts.find((alert: { kind: string }) => alert.kind === "NEGATIVE_TREASURY");
    expect(treasury.amount).toBe(20_000);
  });

  it("keeps a company-scoped user inside their own company", async () => {
    stubMoneyQueries();
    requireAuth.mockResolvedValue({ id: "u2", role: "COMPANY_MANAGER", companyId: "c2" });
    db.company.findMany.mockResolvedValue([{ id: "c2", name: "gulf-copier", nameAr: "الخليج كوبير" }]);

    const response = await GET(request("?companyId=c1"));
    const body = await response.json();

    expect(body.companyId).toBe("c2");
    // His own boxes plus the shared ones; another company's box is never read.
    const treasuryWhere = db.treasury.findMany.mock.calls[0][0].where;
    expect(treasuryWhere.OR).toEqual([{ companyId: "c2" }, { companyId: null }]);
    expect(JSON.stringify(treasuryWhere)).not.toContain("c1");
  });

  it("moves the window when the period changes", async () => {
    stubMoneyQueries();

    const response = await GET(request("?period=last_month"));
    const body = await response.json();

    // November 2026 in Cairo time: 31 Oct 22:00Z → 30 Nov 22:00Z.
    expect(body.period.from).toBe("2026-10-31T22:00:00.000Z");
    expect(body.period.to).toBe("2026-11-30T22:00:00.000Z");
    expect(body.period.previousIsMonth).toBe(true);
  });

  it("returns zeros and no alerts on a quiet database", async () => {
    db.company.findMany.mockResolvedValue([{ id: "c1", name: "alex-copier", nameAr: "اليكس كوبير" }]);
    db.treasury.findMany.mockResolvedValue([]);
    db.treasuryTransaction.groupBy.mockResolvedValue([]);
    db.customerLedger.findMany.mockResolvedValue([]);
    db.customer.findMany.mockResolvedValue([]);
    db.settlement.aggregate.mockResolvedValue({ _sum: { amount: null }, _count: { _all: 0 } });
    db.settlement.findMany.mockResolvedValue([]);
    db.treasury.groupBy.mockResolvedValue([]);
    db.expense.aggregate.mockResolvedValue({ _sum: { amount: null } });
    db.expense.groupBy.mockResolvedValue([]);
    db.payrollRun.aggregate.mockResolvedValue({ _sum: { totalNet: null } });
    db.payrollRun.groupBy.mockResolvedValue([]);
    db.investor.groupBy.mockResolvedValue([]);
    db.salesOrder.findMany.mockResolvedValue([]);
    db.customerPayment.findMany.mockResolvedValue([]);
    db.treasuryTransaction.findMany.mockResolvedValue([]);
    db.returnTransaction.findMany.mockResolvedValue([]);
    db.returnTransaction.groupBy.mockResolvedValue([]);
    db.contract.count.mockResolvedValue(0);
    db.contract.findMany.mockResolvedValue([]);
    db.machine.groupBy.mockResolvedValue([]);
    db.serviceRequest.count.mockResolvedValue(0);
    db.supplier.count.mockResolvedValue(0);
    db.journalEntry.count.mockResolvedValue(0);
    db.purchaseOrder.aggregate.mockResolvedValue({ _sum: { total: null, shippingCost: null } });
    db.supplierPayment.aggregate.mockResolvedValue({ _sum: { amount: null } });
    db.payrollRun.findMany.mockResolvedValue([]);
    db.employee.count.mockResolvedValue(0);
    db.investor.findMany.mockResolvedValue([]);
    db.investorDistribution.findMany.mockResolvedValue([]);
    db.$queryRaw.mockResolvedValue([]);

    const response = await GET(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.cash.total).toBe(0);
    expect(body.receivables.total).toBe(0);
    expect(body.sales.revenue).toBe(0);
    expect(body.sales.marginPct).toBeNull();
    expect(body.stock.value).toBe(0);
    expect(body.alerts).toEqual([]);
  });

  it("gives an engineer his own queue instead of the group's money", async () => {
    requireAuth.mockResolvedValue({ id: "u3", role: "ENGINEER" });
    db.engineer.findUnique.mockResolvedValue({ id: "e1", name: "أحمد" });
    db.serviceRequest.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2);
    db.visit.count.mockResolvedValue(9);
    db.serviceRequest.groupBy.mockResolvedValue([{ engineerId: "e1", _count: { _all: 4 } }]);
    db.serviceRequest.findMany.mockResolvedValue([]);

    const response = await GET(request());
    const body = await response.json();

    expect(body.view).toBe("ENGINEER");
    expect(body.kpis).toEqual({ openRequests: 4, urgentRequests: 2, visitsThisPeriod: 9 });
    // The treasury is not his to read, so the block is absent rather than zeroed.
    expect(body.cash).toBeUndefined();
    expect(db.treasury.findMany).not.toHaveBeenCalled();
  });

  it("maps database failures to a 500 error", async () => {
    db.company.findMany.mockRejectedValue(new Error("connection refused"));

    const response = await GET(request());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.code).toBe("FETCH_FAILED");
    expect(body.error).toBe("تعذر تحميل البيانات. أعد المحاولة.");
  });
});
