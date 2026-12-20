import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildSupplierStatement } from "@/lib/supplier-statement";

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  postTreasuryTransaction: vi.fn(),
  db: {
    purchaseOrder: { aggregate: vi.fn() },
    supplierPayment: { aggregate: vi.fn() },
    customer: { findUnique: vi.fn() },
    payrollItem: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/company-scope", () => ({
  getTreasuryReadScope: vi.fn(),
  resolveTreasuryTargetCompany: vi.fn((_actor: unknown, cid: string | null) => cid || "c1"),
  canActInTreasuryCompany: vi.fn(() => true),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
  };
});

import { POST } from "@/app/api/treasury/transactions/route";

describe("T3/T7/T8: Treasury voucher confirmation warnings & supplier statement format", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
    mocks.db.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      await cb({ auditLog: { create: vi.fn(async () => ({})) } });
      return { id: "tx-new" };
    });
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tx-new" });
  });

  it("T3 (BUG-03): warns (409) on supplier refund with 0 refundable credit unless confirmWarnings=true", async () => {
    mocks.db.purchaseOrder.aggregate.mockResolvedValue({ _sum: { total: 0 } });
    mocks.db.supplierPayment.aggregate.mockResolvedValue({ _sum: { amount: 0 } });

    const req = new Request("http://localhost/api/treasury/transactions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "RECEIPT",
        partyType: "SUPPLIER",
        supplierId: "sup-1",
        amount: 200,
        description: "استرداد مورد",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("SUPPLIER_REFUND_CONFIRM_REQUIRED");

    const reqConfirmed = new Request("http://localhost/api/treasury/transactions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "RECEIPT",
        partyType: "SUPPLIER",
        supplierId: "sup-1",
        amount: 200,
        description: "استرداد مورد",
        confirmWarnings: true,
      }),
    });
    const res2 = await POST(reqConfirmed);
    expect(res2.status).toBe(201);
  });

  it("T3 (BUG-03): formats lastPaymentDate as YYYY-MM-DD and ignores RECEIPT refunds for lastPaymentAmount", () => {
    const st = buildSupplierStatement(
      "sup-1",
      [],
      [],
      "مورد اختبار",
      [
        {
          id: "p1",
          supplierId: "sup-1",
          amount: -200,
          paymentDate: "2026-12-03T00:00:00.000Z",
          paymentMethod: "RECEIPT",
          docNumber: "RCV-2026-0005",
          notes: "استرداد",
        },
        {
          id: "p2",
          supplierId: "sup-1",
          amount: 500,
          paymentDate: "2026-12-01T00:00:00.000Z",
          paymentMethod: "CASH",
          docNumber: "PAY-2026-0001",
          notes: "دفعة",
        },
      ],
    );
    expect(st.lastPaymentDate).toBe("2026-12-01");
    expect(st.lastPaymentAmount).toBe(500);
  });

  it("T7 (BUG-07): warns (409) when customer receipt exceeds debt unless confirmWarnings=true", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ remainingDebt: 5000 });

    const req = new Request("http://localhost/api/treasury/transactions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "RECEIPT",
        partyType: "CUSTOMER",
        customerId: "cust-1",
        amount: 7000,
        description: "تحصيل",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("OVER_DEBT_CONFIRM_REQUIRED");
  });

  it("T8 (BUG-08): warns (409) on salary voucher when employee has no accrued net salary for period", async () => {
    mocks.db.payrollItem.findFirst.mockResolvedValue(null);

    const req = new Request("http://localhost/api/treasury/transactions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "PAYMENT",
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "SALARY",
        amount: 500,
        description: "صرف راتب",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("NO_ACCRUED_SALARY_CONFIRM_REQUIRED");
  });
});
