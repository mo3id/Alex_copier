import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    salesOrder: { findUnique: vi.fn(), update: vi.fn() },
    installment: { findMany: vi.fn(), updateMany: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    $transaction: vi.fn(),
  },
  requireAuth: vi.fn(),
  requireAction: vi.fn(),
  recalculatePaymentStatus: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/payment-status", () => ({
  recalculatePaymentStatus: mocks.recalculatePaymentStatus,
}));

import { POST } from "@/app/api/sales/[id]/installments/route";

const request = () =>
  new Request("http://localhost/api/sales/o1/installments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ installmentIds: ["i1"] }),
  });

describe("installment replay guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1" });
    mocks.prisma.salesOrder.findUnique.mockResolvedValue({
      id: "o1",
      customerId: "c1",
      companyId: "co1",
      paymentMethod: "INSTALLMENT",
      total: 200,
      paidAmount: 0,
      tradeInTotal: 0,
      installments: [],
    });
    mocks.prisma.customer.findUnique.mockResolvedValue({ remainingDebt: 200 });
    mocks.prisma.customer.update.mockResolvedValue({});
    mocks.prisma.customerLedger.upsert.mockResolvedValue({});
    mocks.prisma.salesOrder.update.mockResolvedValue({});
    mocks.prisma.installment.updateMany.mockResolvedValue({ count: 1 });
    mocks.recalculatePaymentStatus.mockResolvedValue("PARTIAL");
    mocks.prisma.$transaction.mockImplementation(
      async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma),
    );
  });

  it("pays an installment once and rejects a replay", async () => {
    mocks.prisma.installment.findMany
      .mockResolvedValueOnce([{ id: "i1", amount: 50 }])
      .mockResolvedValueOnce([]);

    const first = await POST(request(), { params: Promise.resolve({ id: "o1" }) });
    expect(first.status).toBe(200);
    expect(mocks.prisma.installment.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.salesOrder.update).toHaveBeenCalledTimes(1);

    const second = await POST(request(), { params: Promise.resolve({ id: "o1" }) });
    expect(second.status).toBe(400);
    const body = await second.json();
    expect(body.code).toBe("NO_PENDING_INSTALLMENTS");
    expect(mocks.prisma.installment.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.salesOrder.update).toHaveBeenCalledTimes(1);
  });
});
