/**
 * Profit sharing is agreed as a monthly profit per investor — the ownership
 * percentage was removed from the product, so these tests replace the old
 * zero-ownership suite: the same edge cases, expressed on the figure that now
 * drives the money (monthly profit), plus the month position the payment voucher
 * shows before saving.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  prisma: {
    company: { findUnique: vi.fn() },
    investor: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    treasury: { findFirst: vi.fn(async () => ({ id: "tr-1" })) },
    investorDistributionCycle: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
const treasuryMocks = vi.hoisted(() => ({
  ensureDefaultTreasury: vi.fn(),
  postTreasuryTransaction: vi.fn(),
}));
vi.mock("@/lib/treasury", () => treasuryMocks);
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  authFailure: (authed: unknown) =>
    Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));

import { zeroMonthlyProfitWarning } from "@/lib/investor-warnings";
import { investorMonthPosition } from "@/lib/investor-month";
import { buildInvestorStatement } from "@/lib/investor-statement";
import { POST as createInvestor } from "@/app/api/investors/route";
import { PUT as updateInvestor } from "@/app/api/investors/[id]/route";
import { POST as distributeProfits } from "@/app/api/investors/distributions/route";

const jsonRequest = (url: string, method: string, body: unknown) =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("monthly profit drives investor profit sharing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.prisma.investorDistributionCycle.findFirst.mockResolvedValue(null);
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: typeof mocks.prisma) => unknown) => fn(mocks.prisma));
    treasuryMocks.ensureDefaultTreasury.mockResolvedValue({ id: "tr-1" });
    // Defect 32: capital with a receipt now needs an explicit treasury.
    if (mocks.prisma.treasury) mocks.prisma.treasury.findFirst.mockResolvedValue({ id: "tr-1" });
    treasuryMocks.postTreasuryTransaction.mockResolvedValue({ id: "tx-1" });
  });

  it("returns a ZERO_MONTHLY_PROFIT warning", () => {
    expect(zeroMonthlyProfitWarning().code).toBe("ZERO_MONTHLY_PROFIT");
  });

  it("accepts an investor with no monthly profit and warns that he takes no share", async () => {
    mocks.prisma.investor.create.mockResolvedValue({
      id: "inv-0",
      name: "capital only",
      investedAmount: 5000,
      monthlyProfit: 0,
    });
    const res = await createInvestor(
      jsonRequest("http://localhost/api/investors", "POST", {
        name: "capital only",
        companyId: "co1",
        investedAmount: 5000,
        monthlyProfit: 0,
        treasuryId: "tr-1",
      }),
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.warnings).toHaveLength(1);
    expect(data.warnings[0].code).toBe("ZERO_MONTHLY_PROFIT");
  });

  it("accepts an investor with an agreed monthly profit without any ownership input", async () => {
    mocks.prisma.investor.create.mockResolvedValue({
      id: "inv-1",
      name: "profit investor",
      investedAmount: 100000,
      monthlyProfit: 40000,
    });
    const res = await createInvestor(
      jsonRequest("http://localhost/api/investors", "POST", {
        name: "profit investor",
        companyId: "co1",
        investedAmount: 100000,
        monthlyProfit: 40000,
        treasuryId: "tr-1",
      }),
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.warnings).toBeUndefined();
    const createArgs = mocks.prisma.investor.create.mock.calls[0][0];
    expect(createArgs.data).not.toHaveProperty("ownershipPct");
    expect(createArgs.data.monthlyProfit).toBe(40000);
  });

  it("warns when an investor is edited down to a zero monthly profit", async () => {
    mocks.prisma.investor.findUnique.mockResolvedValue({
      id: "inv-0",
      name: "test investor",
      companyId: "co1",
      investedAmount: 1000,
      monthlyProfit: 40000,
    });
    mocks.prisma.investor.update.mockResolvedValue({
      id: "inv-0",
      name: "test investor",
      monthlyProfit: 0,
    });
    const res = await updateInvestor(
      jsonRequest("http://localhost/api/investors/inv-0", "PUT", { monthlyProfit: 0 }),
      { params: Promise.resolve({ id: "inv-0" }) },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.warnings).toHaveLength(1);
    expect(data.warnings[0].code).toBe("ZERO_MONTHLY_PROFIT");
  });

  it("refuses a distribution when no active investor has a monthly profit above zero", async () => {
    mocks.prisma.investor.findMany.mockResolvedValue([
      { id: "inv-1", monthlyProfit: 0 },
      { id: "inv-2", monthlyProfit: 0 },
    ]);
    const res = await distributeProfits(
      jsonRequest("http://localhost/api/investors/distributions", "POST", {
        companyId: "co1",
        totalProfit: 50000,
        cycleDate: "2026-12-01",
      }),
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("NO_MONTHLY_PROFIT");
    expect(mocks.prisma.investorDistributionCycle.create).not.toHaveBeenCalled();
  });

  it("splits the profit in proportion to each investor's monthly profit", async () => {
    mocks.prisma.investor.findMany.mockResolvedValue([
      { id: "inv-1", monthlyProfit: 40000 },
      { id: "inv-2", monthlyProfit: 20000 },
      { id: "inv-3", monthlyProfit: 0 },
    ]);
    mocks.prisma.investorDistributionCycle.create.mockResolvedValue({
      id: "cycle-1",
      totalProfit: 60000,
      distributions: [],
    });
    const res = await distributeProfits(
      jsonRequest("http://localhost/api/investors/distributions", "POST", {
        companyId: "co1",
        totalProfit: 60000,
        cycleDate: "2026-12-01",
      }),
    );
    expect(res.status).toBe(201);
    const createArgs = mocks.prisma.investorDistributionCycle.create.mock.calls[0][0];
    const shares = createArgs.data.distributions.create as Array<{ investorId: string; amount: number }>;
    expect(shares).toEqual([
      { investorId: "inv-1", amount: 40000 },
      { investorId: "inv-2", amount: 20000 },
    ]);
  });

  it("gives the rounding piastres to the last investor so the split equals the total", async () => {
    mocks.prisma.investor.findMany.mockResolvedValue([
      { id: "inv-1", monthlyProfit: 3333.33 },
      { id: "inv-2", monthlyProfit: 3333.33 },
      { id: "inv-3", monthlyProfit: 3333.34 },
    ]);
    mocks.prisma.investorDistributionCycle.create.mockResolvedValue({
      id: "cycle-2",
      totalProfit: 100,
      distributions: [],
    });
    const res = await distributeProfits(
      jsonRequest("http://localhost/api/investors/distributions", "POST", {
        companyId: "co1",
        totalProfit: 100,
        cycleDate: "2026-12-02",
      }),
    );
    expect(res.status).toBe(201);
    const createArgs = mocks.prisma.investorDistributionCycle.create.mock.calls[0][0];
    const shares = createArgs.data.distributions.create as Array<{ amount: number }>;
    const sum = Math.round(shares.reduce((acc, share) => acc + share.amount, 0) * 100) / 100;
    expect(sum).toBe(100);
  });

  it("shows the month position and flags a payment above what is left", () => {
    // 40,000 due this month, 20,000 still owed from earlier months, nothing paid
    // yet: the total owed is 60,000, and paying 70,000 goes 10,000 over.
    const position = investorMonthPosition(40000, 20000, 0, 70000);
    expect(position.entitlement).toBe(40000);
    expect(position.carriedOver).toBe(20000);
    expect(position.totalDue).toBe(60000);
    expect(position.remainingAfter).toBe(-10000);
    expect(position.exceeds).toBe(true);

    const withinTotal = investorMonthPosition(40000, 20000, 0, 60000);
    expect(withinTotal.remainingAfter).toBe(0);
    expect(withinTotal.exceeds).toBe(false);

    // What was already paid this month comes off before the new payment.
    const afterEarlierPayments = investorMonthPosition(40000, 20000, 50000, 15000);
    expect(afterEarlierPayments.remaining).toBe(10000);
    expect(afterEarlierPayments.remainingAfter).toBe(-5000);
    expect(afterEarlierPayments.exceeds).toBe(true);
  });

  it("carries what is not paid from one month into the next", () => {
    const asOf = new Date("2026-12-20T10:00:00.000Z");
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "profit investor",
        investedAmount: 100000,
        monthlyProfit: 40000,
        createdAt: "2026-10-01T00:00:00.000Z",
      },
      [],
      [],
      asOf,
      "ar",
    );
    // October and November are behind us, December is the open month.
    expect(statement.month.entitlement).toBe(40000);
    expect(statement.month.carriedOver).toBe(80000);
    expect(statement.month.totalDue).toBe(120000);
    expect(statement.month.paid).toBe(0);
    expect(statement.month.remaining).toBe(120000);
    expect(statement.balance).toBe(120000);
  });

  it("takes this month's payments out of the month and earlier payments out of the carry-over", () => {
    const asOf = new Date("2026-12-20T10:00:00.000Z");
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "profit investor",
        investedAmount: 100000,
        monthlyProfit: 40000,
        createdAt: "2026-10-01T00:00:00.000Z",
      },
      [],
      [
        {
          id: "tx-nov",
          voucherNumber: "PAY-NOV",
          voucherType: "PAYMENT",
          direction: "OUT",
          amount: 20000,
          transactionDate: "2026-11-10T00:00:00.000Z",
          description: "صرف دفعة أرباح",
        },
        {
          id: "tx-dec",
          voucherNumber: "PAY-DEC",
          voucherType: "PAYMENT",
          direction: "OUT",
          amount: 15000,
          transactionDate: "2026-12-05T00:00:00.000Z",
          description: "صرف دفعة أرباح",
        },
      ],
      asOf,
      "ar",
    );
    expect(statement.month.carriedOver).toBe(60000);
    expect(statement.month.entitlement).toBe(40000);
    expect(statement.month.totalDue).toBe(100000);
    expect(statement.month.paid).toBe(15000);
    expect(statement.month.remaining).toBe(85000);
    expect(statement.balance).toBe(85000);
  });

  it("applies an edited monthly amount to the months that are not recorded yet", () => {
    const asOf = new Date("2026-12-20T10:00:00.000Z");
    // November was already distributed at 40,000, then the agreed amount was
    // raised to 50,000: November keeps its recorded figure, December uses the new
    // one, and the total is 90,000 — not 100,000 and not 80,000.
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "profit investor",
        investedAmount: 100000,
        monthlyProfit: 50000,
        createdAt: "2026-11-01T00:00:00.000Z",
      },
      [
        {
          id: "dist-nov",
          amount: 40000,
          createdAt: "2026-11-30T00:00:00.000Z",
          cycle: { id: "c1", cycleDate: "2026-11-30T00:00:00.000Z", notes: null },
        },
      ],
      [],
      asOf,
      "ar",
    );
    expect(statement.totalProfits).toBe(90000);
    expect(statement.month.entitlement).toBe(50000);
    expect(statement.month.carriedOver).toBe(40000);
    expect(statement.month.totalDue).toBe(90000);
  });
});
