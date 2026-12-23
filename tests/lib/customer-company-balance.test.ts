import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    customer: { findUnique: vi.fn() },
    salesOrder: { findMany: vi.fn() },
    customerPayment: { findMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    settlement: { findMany: vi.fn() },
    treasuryTransaction: { findMany: vi.fn() },
    company: { findMany: vi.fn() },
  };
  return { db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { buildCustomerCompanyBalances, companyBalanceOf } from "@/lib/customer-company-balance";
import { buildCustomerStatement } from "@/lib/customer-statement";

const D = (iso: string) => new Date(iso);

const sale = (overrides: Record<string, unknown> = {}) => ({
  id: "so-1",
  customerId: "cust-1",
  companyId: "co-a",
  total: 5000,
  paymentMethod: "CREDIT",
  tradeInTotal: 0,
  status: "CONFIRMED",
  orderDate: D("2026-01-01"),
  createdAt: D("2026-01-01"),
  notes: null,
  ...overrides,
});

const payment = (overrides: Record<string, unknown> = {}) => ({
  customerId: "cust-1",
  companyId: "co-a",
  amount: 1000,
  paymentDate: D("2026-01-10"),
  createdAt: D("2026-01-10"),
  notes: null,
  ...overrides,
});

function reset() {
  for (const model of Object.values(mocks.db)) {
    for (const fn of Object.values(model)) fn.mockReset();
  }
  mocks.db.company.findMany.mockResolvedValue([]);
}

function seed(s: {
  sales?: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
  returns?: Array<Record<string, unknown>>;
  settlements?: Array<Record<string, unknown>>;
  treasuryTxs?: Array<Record<string, unknown>>;
}) {
  mocks.db.salesOrder.findMany.mockResolvedValue(s.sales ?? []);
  mocks.db.customerPayment.findMany.mockResolvedValue(s.payments ?? []);
  mocks.db.returnTransaction.findMany.mockResolvedValue(s.returns ?? []);
  mocks.db.settlement.findMany.mockResolvedValue(s.settlements ?? []);
  mocks.db.treasuryTransaction.findMany.mockResolvedValue(s.treasuryTxs ?? []);
}

const load = async (remainingDebt: number) => {
  const map = await buildCustomerCompanyBalances([{ id: "cust-1", remainingDebt }]);
  return map.get("cust-1")!;
};

describe("customer company balances", () => {
  beforeEach(reset);

  it("counts a credit invoice under its company and a cash invoice at zero", async () => {
    seed({
      sales: [sale({ total: 5000 }), sale({ total: 900, paymentMethod: "CASH" })],
    });

    const balances = await load(5000);
    expect(companyBalanceOf(balances, "co-a")).toBe(5000);
    expect(balances.unallocated).toBe(0);
  });

  it("takes the trade-in value off the invoice", async () => {
    seed({ sales: [sale({ total: 9000, tradeInTotal: 2000 })] });
    const balances = await load(7000);
    expect(companyBalanceOf(balances, "co-a")).toBe(7000);
  });

  it("ignores a cancelled invoice", async () => {
    seed({ sales: [sale({ status: "CANCELLED" })] });
    const balances = await load(0);
    expect(companyBalanceOf(balances, "co-a")).toBe(0);
  });

  it("reduces only the company that received the payment", async () => {
    seed({
      sales: [sale({ total: 5000 }), sale({ companyId: "co-b", total: 2000 })],
      payments: [payment({ amount: 1000 })],
    });

    const balances = await load(6000);
    expect(companyBalanceOf(balances, "co-a")).toBe(4000);
    expect(companyBalanceOf(balances, "co-b")).toBe(2000);
    expect(balances.unallocated).toBe(0);
  });

  it("keeps a payment that names no company out of every company", async () => {
    seed({
      sales: [sale({ total: 5000 })],
      payments: [payment({ companyId: null, amount: 1000 })],
    });

    const balances = await load(4000);
    expect(companyBalanceOf(balances, "co-a")).toBe(5000);
    expect(balances.byCompany.find((row) => row.companyId === null)?.balance).toBe(-1000);
    expect(balances.unallocated).toBe(0);
  });

  it("applies approved returns and verified settlements only", async () => {
    seed({
      sales: [sale({ total: 10000 })],
      returns: [{ customerId: "cust-1", companyId: "co-a", total: 1000, status: "APPROVED", type: "SALE_RETURN" }],
      settlements: [
        { customerId: "cust-1", companyId: "co-a", amount: 500, direction: "ADDITION", status: "VERIFIED" },
        { customerId: "cust-1", companyId: "co-a", amount: 700, direction: "ADDITION", status: "INITIAL" },
        { customerId: "cust-1", companyId: "co-a", amount: 300, direction: "SUBTRACTION", status: "VERIFIED" },
      ],
    });

    const balances = await load(8800);
    // 10000 - 1000 - 500 + 300; the INITIAL settlement moves nothing.
    expect(companyBalanceOf(balances, "co-a")).toBe(8800);
  });

  it("ignores a reversed treasury voucher and its counter entry", async () => {
    seed({
      sales: [sale({ total: 5000 })],
      treasuryTxs: [
        { id: "tx-1", customerId: "cust-1", companyId: "co-a", amount: 200, reversedTransactionId: null },
        { id: "tx-2", customerId: "cust-1", companyId: "co-a", amount: -200, reversedTransactionId: "tx-1" },
      ],
    });

    const balances = await load(5000);
    expect(companyBalanceOf(balances, "co-a")).toBe(5000);
  });

  it("reports debt the movements cannot explain as unallocated, and the parts still add up", async () => {
    seed({ sales: [sale({ total: 3000 })] });

    // The customer owes 5000 but only 3000 is backed by a recorded invoice.
    const balances = await load(5000);
    expect(companyBalanceOf(balances, "co-a")).toBe(3000);
    expect(balances.unallocated).toBe(2000);
    const total = balances.byCompany.reduce((sum, row) => sum + row.balance, 0) + balances.unallocated;
    expect(total).toBe(5000);
  });

  it("agrees with the statement parts for the same customer", async () => {
    const fixtures = {
      sales: [sale({ total: 5000 }), sale({ companyId: "co-b", total: 2000 }), sale({ total: 900, paymentMethod: "CASH" })],
      payments: [payment({ amount: 1000 }), payment({ companyId: null, amount: 250 })],
      returns: [{ customerId: "cust-1", companyId: "co-b", total: 500, status: "APPROVED", type: "SALE_RETURN", createdAt: D("2026-01-11"), reason: null }],
      settlements: [],
      treasuryTxs: [],
    };
    seed(fixtures);
    mocks.db.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      name: "أحمد رجب",
      companyName: null,
      phone: null,
      totalDebt: 0,
      remainingDebt: 6250,
    });

    const statement = await buildCustomerStatement("cust-1");
    const balances = await load(6250);

    for (const part of statement?.parts ?? []) {
      if (part.kind !== "COMPANY") continue;
      expect(companyBalanceOf(balances, part.companyId as string)).toBe(part.closingBalance);
    }
    expect(balances.byCompany.find((row) => row.companyId === null)?.balance).toBe(-250);
    // Statement moved the card-vs-movements gap from unallocatedOpening to cardDifference (closing - remainingDebt).
    expect(balances.unallocated).toBe(-(statement?.cardDifference ?? 0));
  });

  it("puts an opening balance on the company its customer belongs to, not in «غير موزّع»", async () => {
    seed({ sales: [], payments: [], returns: [], settlements: [], treasuryTxs: [] });
    // A customer entered with an opening balance of 8,500 and no movements:
    // his row and his ledger both say جملة آلات.
    const map = await buildCustomerCompanyBalances([
      { id: "cust-1", remainingDebt: 8500, companyId: "co-machines", ledgerCompanyIds: ["co-machines"] },
    ]);
    const row = map.get("cust-1")!;

    expect(row.unallocated).toBe(0);
    expect(row.byCompany).toEqual([{ companyId: "co-machines", balance: 8500 }]);
  });
});
