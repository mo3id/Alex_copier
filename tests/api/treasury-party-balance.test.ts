import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    customer: { findUnique: vi.fn() },
    customerLedger: { findUnique: vi.fn() },
    salesOrder: { findMany: vi.fn() },
    supplier: { findUnique: vi.fn() },
    purchaseOrder: { findMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    supplierPayment: { findMany: vi.fn() },
    // The supplier's opening balance comes from his ledger row; without it the
    // mock makes every supplier look like he opened at zero.
    supplierLedger: { findMany: vi.fn() },
    treasuryTransaction: { findMany: vi.fn() },
    employee: { findUnique: vi.fn() },
    employeeAdvance: { findMany: vi.fn() },
    employeeLoan: { findMany: vi.fn() },
    payrollItem: { findMany: vi.fn() },
    investor: { findUnique: vi.fn() },
    investorDistribution: { findMany: vi.fn() },
    contract: { findUnique: vi.fn() },
  };
  return {
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    db,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: vi.fn(),
  requireAnyAction: vi.fn(),
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (fn: unknown) => fn,
}));

import { GET } from "@/app/api/treasury/party-balance/route";

describe("GET /api/treasury/party-balance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.supplierLedger.findMany.mockResolvedValue([]);
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
    mocks.requirePageAccess.mockResolvedValue({
      id: "u1",
      role: "ACCOUNTANT",
      companyId: "c1",
      companyAccessIds: ["c1", "c2"],
    });
  });

  it("reports customer receivable (عليه للشركة) and suggests remaining amount on receipt", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      name: "شركة النور",
      totalDebt: 5000,
      remainingDebt: 3200,
    });
    mocks.db.customerLedger.findUnique.mockResolvedValue({ balance: 3200 });
    mocks.db.salesOrder.findMany.mockResolvedValue([
      { id: "so-1", total: 5000, paidAmount: 1800 },
    ]);

    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c1&partyType=CUSTOMER&partyId=cust-1&voucherType=RECEIPT",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.standing).toBe("RECEIVABLE");
    expect(body.primaryAmount).toBe(3200);
    expect(body.suggestedAmount).toBe(3200);
  });

  it("reports customer credit (له عند الشركة) on negative balance and suggests on payment", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({
      id: "cust-2",
      name: "عميل دائن",
      totalDebt: 1000,
      remainingDebt: -750,
    });
    mocks.db.customerLedger.findUnique.mockResolvedValue({ balance: -750 });
    mocks.db.salesOrder.findMany.mockResolvedValue([]);

    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c1&partyType=CUSTOMER&partyId=cust-2&voucherType=PAYMENT",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.standing).toBe("PAYABLE");
    expect(body.primaryAmount).toBe(750);
    expect(body.suggestedAmount).toBe(750);
  });

  it("reports supplier payable (له عند الشركة) from purchases minus payments and treasury refunds", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({
      id: "sup-1",
      name: "مورد اختبارات",
      companyId: "c1",
    });
    mocks.db.purchaseOrder.findMany.mockResolvedValue([
      {
        id: "po-1",
        supplierId: "sup-1",
        companyId: "c1",
        status: "RECEIVED",
        total: 10000,
        orderDate: new Date("2026-11-01"),
        createdAt: new Date("2026-11-01"),
        notes: null,
        paymentMethod: "CREDIT",
        paidAmount: 0,
      },
    ]);
    mocks.db.returnTransaction.findMany.mockResolvedValue([]);
    mocks.db.supplierPayment.findMany.mockResolvedValue([
      {
        id: "sp-1",
        supplierId: "sup-1",
        companyId: "c1",
        purchaseOrderId: null,
        amount: 4000,
        paymentDate: new Date("2026-11-05"),
        paymentMethod: "CASH",
        docNumber: "PAY-2026-0001",
        notes: null,
        createdAt: new Date("2026-11-05"),
      },
    ]);
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([]);

    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c1&partyType=SUPPLIER&partyId=sup-1&voucherType=PAYMENT",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.standing).toBe("PAYABLE");
    expect(body.primaryAmount).toBe(6000);
    expect(body.suggestedAmount).toBe(6000);
  });

  it("reports employee unpaid salary and outstanding advances/loans", async () => {
    mocks.db.employee.findUnique.mockResolvedValue({
      id: "emp-1",
      companyId: "c1",
      fullName: "Ahmed Ali",
      fullNameAr: "أحمد علي",
      baseSalary: 8000,
    });
    mocks.db.employeeAdvance.findMany.mockResolvedValue([
      { id: "adv-1", amount: 1500, status: "APPROVED", disbursedAt: new Date(), payrollItemId: null },
    ]);
    mocks.db.employeeLoan.findMany.mockResolvedValue([
      {
        id: "loan-1",
        totalAmount: 4000,
        status: "DEDUCTING",
        disbursedAt: new Date(),
        Installments: [{ amount: 1000 }, { amount: 1000 }],
      },
    ]);
    mocks.db.payrollItem.findMany.mockResolvedValue([{ netSalary: 6500 }]);

    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c1&partyType=EMPLOYEE&partyId=emp-1&voucherType=PAYMENT",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.standing).toBe("PAYABLE");
    expect(body.suggestedAmount).toBe(6500);
    expect(body.headline).toContain("6,500");
    expect(body.headline).toContain("3,500");
    expect(mocks.db.employeeLoan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          Installments: {
            where: { status: "PENDING_PAY" },
            select: { amount: true },
          },
        }),
      }),
    );
  });

  it("reports investor unpaid distributed profits", async () => {
    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      name: "مستثمر",
      companyId: "c1",
      investedAmount: 100000,
      monthlyProfit: 5000,
    });
    mocks.db.investorDistribution.findMany.mockResolvedValue([
      { id: "d1", amount: 5000, paidAt: null },
    ]);
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([]);

    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c1&partyType=INVESTOR&partyId=inv-1&voucherType=PAYMENT",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.standing).toBe("PAYABLE");
    expect(body.suggestedAmount).toBe(5000);
  });

  it("refuses cross-company requests outside UserCompanyAccess", async () => {
    mocks.requirePageAccess.mockResolvedValueOnce({
      id: "u1",
      role: "COMPANY_MANAGER",
      companyId: "c1",
      companyAccessIds: ["c1", "c2"],
    });
    const res = await GET(
      new Request(
        "http://localhost/api/treasury/party-balance?companyId=c9&partyType=CUSTOMER&partyId=cust-1",
      ),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY_FORBIDDEN");
  });
});
