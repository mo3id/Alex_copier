import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    customer: {
      update: vi.fn(),
      findUnique: vi.fn(),
    },
    customerLedger: {
      upsert: vi.fn(),
    },
    customerPayment: {
      create: vi.fn(),
    },
    salesOrder: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    treasury: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    treasuryTransaction: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    account: { findFirst: vi.fn(async ({ where }: any) => ({ id: `acc-${where?.code ?? "1001"}`, code: where?.code ?? "1001" })) },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    journalEntry: {
      create: vi.fn(async () => ({ id: "je-1" })),
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
  };
  return {
    prisma: {
      customer: { findUnique: vi.fn() },
      company: { findUnique: vi.fn() },
      $transaction: vi.fn(),
    },
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    recalculatePaymentStatus: vi.fn(),
    getEffectiveTotal: vi.fn(),
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));
vi.mock("@/lib/payment-status", () => ({
  recalculatePaymentStatus: mocks.recalculatePaymentStatus,
  getEffectiveTotal: mocks.getEffectiveTotal,
}));

import { POST } from "@/app/api/customers/[id]/payments/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER" };

const jsonRequest = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const customer = {
  id: "c1", name: "خالد", totalDebt: 1000, remainingDebt: 1000,
  companyName: null, contactPerson: null, phone: null, email: null, address: null,
  customerType: "INDIVIDUAL", taxNumber: null, creditLimit: 0,
  gpsLat: null, gpsLng: null, tradeRegister: null, paymentTerms: null,
  companyId: null, whatsapp: null, city: null, governorate: null,
  createdAt: "2026-01-01", updatedAt: "2026-01-01",
};

describe("customer payment auto-distribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.tx.treasury.findUnique.mockResolvedValue({ id: "tr-1", companyId: "co1", isActive: true, isDefault: true, name: "خزينة" });
    mocks.tx.treasury.findFirst.mockResolvedValue({ id: "tr-1", companyId: "co1", isActive: true, isDefault: true, name: "خزينة" });
    mocks.prisma.customer.findUnique.mockResolvedValue(customer);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "co1" });

    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.tx) => Promise<unknown>) => {
      return cb(mocks.tx);
    });

    mocks.recalculatePaymentStatus.mockResolvedValue("PARTIAL");
    mocks.getEffectiveTotal.mockImplementation(async (_tx: unknown, _id: string, total: number) => total);
    mocks.tx.salesOrder.findMany.mockResolvedValue([
      { id: "o1", total: 800, paidAmount: 0 },
      { id: "o2", total: 200, paidAmount: 0 },
    ]);
    mocks.tx.customerPayment.create.mockImplementation(async (args: { data: { amount: number } }) => ({
      id: "pay1", ...args.data,
    }));
    mocks.tx.customer.update.mockResolvedValue({});
    mocks.tx.salesOrder.update.mockResolvedValue({});
    mocks.tx.customerLedger.upsert.mockResolvedValue({});
    mocks.tx.treasury.findFirst.mockResolvedValue(null);
    const treasury = {
      id: "tr1", companyId: "co1", isActive: true, currency: "EGP", type: "CASH",
      currentBalance: 0, allowNegative: true,
    };
    mocks.tx.treasury.findUnique.mockResolvedValue(treasury);
    mocks.tx.treasury.upsert.mockResolvedValue(treasury);
    mocks.tx.treasury.update.mockResolvedValue({ currentBalance: 0 });
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.tx.treasuryTransaction.create.mockImplementation(async (args: { data: object }) => ({
      id: "tx1", ...args.data,
    }));
  });

  it("distributes payment FIFO across unpaid orders and updates paidAmount", async () => {
    const res = await POST(
      jsonRequest("http://localhost/api/customers/c1/payments", "POST", {
        amount: 600, companyId: "co1", treasuryId: "tr-1", paymentMethod: "كاش",
      }),
      { params: Promise.resolve({ id: "c1" }) },
    );

    expect(res.status).toBe(201);
    // First order fully paid (800 updated by 600)
    expect(mocks.tx.salesOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paidAmount: { increment: 600 } } })
    );
    // remaining 200 from second order untouched since only 600 applied
    expect(mocks.tx.salesOrder.update).toHaveBeenCalledTimes(1);
    // ledger decremented by full payment
    const ledgerCall = mocks.tx.customerLedger.upsert.mock.calls[0][0];
    expect(ledgerCall.update.balance.decrement).toBe(600);
  });

  it("distributes across all customer orders regardless of selected company", async () => {
    mocks.tx.treasury.findUnique.mockResolvedValue({
      id: "tr1", companyId: "co2", isActive: true, currency: "EGP", type: "CASH",
      currentBalance: 0, allowNegative: true,
    });
    mocks.tx.salesOrder.findMany.mockResolvedValue([
      { id: "o1", total: 800, paidAmount: 0, companyId: "co1" },
      { id: "o2", total: 200, paidAmount: 0, companyId: "co1" },
    ]);
    const res = await POST(
      jsonRequest("http://localhost/api/customers/c1/payments", "POST", {
        amount: 300, companyId: "co2", treasuryId: "tr-1", paymentMethod: "كاش",
      }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    expect(res.status).toBe(201);
    // Even though a different company was selected, the payment still hits the
    // customer's outstanding orders so the owning company's report stays live.
    expect(mocks.tx.salesOrder.update).toHaveBeenCalledTimes(1);
  });

  it("refuses a payment with no company, so the cash side is never skipped", async () => {
    const res = await POST(
      jsonRequest("http://localhost/api/customers/c1/payments", "POST", { amount: 300, treasuryId: "tr-1", paymentMethod: "كاش" }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("COMPANY_REQUIRED");
    expect(mocks.tx.customerPayment.create).not.toHaveBeenCalled();
  });

  it("turns an overpayment into credit under the customer's account", async () => {
    const res = await POST(
      jsonRequest("http://localhost/api/customers/c1/payments", "POST", {
        amount: 2000, companyId: "co1", treasuryId: "tr-1", paymentMethod: "كاش",
      }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    expect(res.status).toBe(201);
    const updateCall = mocks.tx.customer.update.mock.calls[0][0];
    // The debt is decremented inside the transaction, not written from the
    // figure read before it: two payments landing together used to overwrite
    // each other and leave the card with more debt than the statement showed.
    expect(updateCall.data.remainingDebt).toEqual({ decrement: 2000 });
  });
});
