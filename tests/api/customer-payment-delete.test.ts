import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    customerPayment: { delete: vi.fn(), findFirst: vi.fn() },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    approvalLog: { create: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { deleteMany: vi.fn(async () => ({ count: 0 })), findMany: vi.fn(async () => []) },
  };
  return {
    prisma: {
      customerPayment: { findUnique: vi.fn() },
      customer: { findUnique: vi.fn() },
      treasuryTransaction: { findFirst: vi.fn() },
      $transaction: vi.fn(),
    },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    reverseTreasuryTransaction: vi.fn(),
    softDeleteTreasuryTransaction: vi.fn(),
    writeTreasuryAudit: vi.fn(),
    applyCustomerPaymentDelta: vi.fn(),
    ownEngineerId: vi.fn(),
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/treasury")>();
  return {
    ...actual,
    reverseTreasuryTransaction: mocks.reverseTreasuryTransaction,
    softDeleteTreasuryTransaction: mocks.softDeleteTreasuryTransaction,
    writeTreasuryAudit: mocks.writeTreasuryAudit,
  };
});
vi.mock("@/lib/customer-payment-sync", () => ({
  applyCustomerPaymentDelta: mocks.applyCustomerPaymentDelta,
  isLockedCustomerPayment: () => false,
  linkedOrderIdFromNotes: () => null,
  PaymentSyncError: class PaymentSyncError extends Error {},
}));
vi.mock("@/lib/engineer-scope", () => ({ ownEngineerId: mocks.ownEngineerId }));

import { DELETE } from "@/app/api/customers/[id]/payments/[paymentId]/route";

const req = (body?: unknown) =>
  new Request("http://localhost/api/customers/c1/payments/p1", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const params = { params: Promise.resolve({ id: "c1", paymentId: "p1" }) };

const payment = { id: "p1", customerId: "c1", companyId: "co-a", amount: 500, paymentDate: new Date("2026-01-10"), notes: null };

describe("DELETE customer payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.prisma.customerPayment.findUnique.mockResolvedValue(payment);
    mocks.prisma.customer.findUnique.mockResolvedValue({ engineerId: null });
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
    mocks.tx.customerPayment.findFirst.mockResolvedValue(null);
    mocks.tx.customerPayment.delete.mockResolvedValue({});
    mocks.tx.customer.update.mockResolvedValue({});
    mocks.tx.customerLedger.upsert.mockResolvedValue({});
    mocks.tx.approvalLog.create.mockResolvedValue({});
    mocks.reverseTreasuryTransaction.mockResolvedValue({ voucherNumber: "PAY-2026-0099" });
    mocks.softDeleteTreasuryTransaction.mockResolvedValue({ id: "tx-1" });
  });

  it("refuses to delete without a written reason", async () => {
    const res = await DELETE(req({}), params);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("DELETE_REASON_REQUIRED");
    // Nothing moved: no reversal, no deletion.
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
    expect(mocks.tx.customerPayment.delete).not.toHaveBeenCalled();
  });

  it("refuses a reason shorter than three characters", async () => {
    const res = await DELETE(req({ reason: "غل" }), params);
    expect(res.status).toBe(400);
  });

  it("deletes the receipt voucher with the payment, not just reverses it", async () => {
    mocks.prisma.treasuryTransaction.findFirst.mockResolvedValue({ id: "tx-1", companyId: "co-a" });

    const res = await DELETE(req({ reason: "العميل دفع مرتين بالغلط" }), params);
    expect(res.status).toBe(200);

    // Momen's decision (26/12): the receipt and its reversal leave the treasury
    // with the payment. Deleting the voucher restores the cash and closes its
    // journal entry out; reversing and keeping both left a deleted payment as a
    // pair of vouchers nobody could read as «gone».
    expect(mocks.softDeleteTreasuryTransaction).toHaveBeenCalledWith(
      mocks.tx,
      "tx-1",
      "u1",
      "حذف دفعة عميل — العميل دفع مرتين بالغلط",
    );
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();

    // The payment's own values are kept in the audit row, because the row is gone.
    const audit = mocks.tx.auditLog.create.mock.calls[0][0].data;
    expect(audit.entity).toBe("CustomerPayment");
    expect(audit.action).toBe("DELETE");
    expect(audit.before).toMatchObject({ id: "p1", amount: 500 });

    const log = mocks.tx.approvalLog.create.mock.calls[0][0].data;
    expect(log.entityType).toBe("CustomerPayment");
    expect(log.action).toBe("DELETE");
    expect(log.notes).toContain("العميل دفع مرتين بالغلط");
  });

  it("restores the debt and the stamp when the payment had no voucher", async () => {
    mocks.prisma.treasuryTransaction.findFirst.mockResolvedValue(null);

    const res = await DELETE(req({ reason: "تسجيل خاطئ" }), params);
    expect(res.status).toBe(200);

    expect(mocks.tx.customerPayment.delete).toHaveBeenCalledWith({ where: { id: "p1" } });
    const update = mocks.tx.customer.update.mock.calls.find(
      (call) => call[0]?.data?.remainingDebt,
    );
    expect(update?.[0].data.remainingDebt).toEqual({ increment: 500 });
    const log = mocks.tx.approvalLog.create.mock.calls[0][0].data;
    expect(log.notes).toContain("تسجيل خاطئ");
  });
});
