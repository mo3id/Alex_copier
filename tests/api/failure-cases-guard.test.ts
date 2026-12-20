import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    company: { findUnique: vi.fn(async () => ({ id: "c1" })) },
    customer: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    customerPayment: { count: vi.fn(async () => 0) },
    salesOrder: { count: vi.fn(async () => 0), create: vi.fn() },
    contract: { count: vi.fn(async () => 0) },
    serviceRequest: { count: vi.fn(async () => 0) },
    returnTransaction: { count: vi.fn(async () => 0) },
    settlement: { count: vi.fn(async () => 0) },
    treasury: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    treasuryTransaction: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null),
      create: vi.fn(),
    },
    warehouseInventory: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    db,
    requireAuth: vi.fn(),
    requireAction: vi.fn(),
    requirePageAccess: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
  requirePageAccess: mocks.requirePageAccess,
  requireAnyAction: mocks.requireAction,
}));

import { POST as postTreasuryTx } from "@/app/api/treasury/transactions/route";
import { DELETE as deleteTreasury } from "@/app/api/treasury/[id]/route";
import { POST as postInventory } from "@/app/api/inventory/route";
import { POST as postCustomer } from "@/app/api/customers/route";
import { POST as postContract } from "@/app/api/contracts/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: "c1" };

const jsonReq = (url: string, method: string, body?: object) =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

describe("T14 — Missing failure-case guards (Arabic messages, codes, and zero DB writes)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(actor);
    mocks.requireAction.mockResolvedValue(actor);
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));
  });

  it("1) insufficient treasury balance refuses with 409 INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED and writes nothing", async () => {
    mocks.db.treasury.findUnique.mockResolvedValue({
      id: "tr-1",
      companyId: "c1",
      name: "الخزينة الرئيسية",
      isActive: true,
      allowNegative: true,
      currentBalance: 100,
    });

    const res = await postTreasuryTx(
      jsonReq("http://localhost/api/treasury/transactions", "POST", {
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "PAYMENT",
        partyType: "OTHER",
        amount: 500,
        transactionDate: "2026-12-01",
        description: "صرف اختباري",
      }),
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED");
    expect(body.error).toMatch(/[\u0600-\u06FF]/);
    expect(mocks.db.treasuryTransaction.create).not.toHaveBeenCalled();
    expect(mocks.db.treasury.update).not.toHaveBeenCalled();
  });

  it("2) missing permission returns 403 FORBIDDEN and performs zero DB writes", async () => {
    mocks.requireAction.mockResolvedValueOnce(null);
    mocks.requireAuth.mockResolvedValueOnce({ id: "u2", role: "EMPLOYEE", companyId: "c1" });

    const res = await postCustomer(
      jsonReq("http://localhost/api/customers", "POST", { name: "عميل اختبار" }),
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("FORBIDDEN");
    expect(mocks.db.customer.create).not.toHaveBeenCalled();
  });

  it("3) deleting a treasury with live vouchers is refused with 409 TREASURY_HAS_LIVE_VOUCHERS and deletes nothing", async () => {
    mocks.db.treasury.findUnique.mockResolvedValue({
      id: "tr-1",
      companyId: "c1",
      _count: { transactions: 4 },
    });

    const res = await deleteTreasury(
      jsonReq("http://localhost/api/treasury/tr-1?force=true", "DELETE"),
      { params: Promise.resolve({ id: "tr-1" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("TREASURY_HAS_LIVE_VOUCHERS");
    expect(body.error).toContain("4");
    expect(mocks.db.treasury.delete).not.toHaveBeenCalled();
  });

  it("4) negative or zero quantity in inventory movement is refused with 400 Arabic message and writes nothing", async () => {
    const res = await postInventory(
      jsonReq("http://localhost/api/inventory", "POST", {
        warehouseId: "wh-1",
        productId: "p-1",
        quantity: -5,
        movementType: "PURCHASE_IN",
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/[\u0600-\u06FF]/);
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
    expect(mocks.db.warehouseInventory.update).not.toHaveBeenCalled();
  });

  it("5) incomplete input (empty customer name, zero treasury amount, missing company on contract) returns 400 with code and Arabic message", async () => {
    const emptyName = await postCustomer(
      jsonReq("http://localhost/api/customers", "POST", { name: "   " }),
    );
    expect(emptyName.status).toBe(400);
    const emptyNameBody = await emptyName.json();
    expect(emptyNameBody.error).toMatch(/[\u0600-\u06FF]/);
    expect(mocks.db.customer.create).not.toHaveBeenCalled();

    const zeroAmount = await postTreasuryTx(
      jsonReq("http://localhost/api/treasury/transactions", "POST", {
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "RECEIPT",
        partyType: "OTHER",
        amount: 0,
        transactionDate: "2026-12-01",
        description: "سند صفر",
      }),
    );
    expect(zeroAmount.status).toBe(400);
    const zeroBody = await zeroAmount.json();
    expect(zeroBody.error).toMatch(/[\u0600-\u06FF]/);
    expect(mocks.db.treasuryTransaction.create).not.toHaveBeenCalled();

    const missingCompany = await postContract(
      jsonReq("http://localhost/api/contracts", "POST", {
        customerId: "cust-1",
        contractType: "MAINTENANCE_ONLY",
        billingCycle: "MONTHLY",
        startDate: "2026-12-01",
        endDate: "2027-12-01",
      }),
    );
    expect(missingCompany.status).toBe(400);
    const missingBody = await missingCompany.json();
    expect(missingBody.code).toBe("CONTRACT_FIELDS_REQUIRED");
    expect(missingBody.error).toMatch(/[\u0600-\u06FF]/);
  });
});
