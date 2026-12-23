import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ت11 — an item created with an opening quantity used to post a standalone
 * opening entry on 3900 without asking, even after the company's opening entry
 * was already posted. It now asks first, and it refuses once the company's
 * opening position is closed, so the approved opening entry cannot grow a
 * second credit behind the accountant's back.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    product: { create: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    warehouseInventory: { upsert: vi.fn() },
    stockMovement: { create: vi.fn() },
    account: { findFirst: vi.fn(), create: vi.fn() },
  };
  const prisma = {
    company: { findUnique: vi.fn() },
    journalEntry: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  return {
    tx,
    prisma,
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(),
    postJournalEntry: vi.fn(),
    resolveAccountId: vi.fn(),
    findProductWithSameName: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/audit", () => ({ auditTransaction: mocks.auditTransaction }));
vi.mock("@/lib/product-uniqueness", () => ({
  findProductWithSameName: mocks.findProductWithSameName,
  duplicateProductMessage: () => "الصنف موجود بالفعل",
}));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: mocks.postJournalEntry,
  resolveAccountId: mocks.resolveAccountId,
  AccountingError: class AccountingError extends Error {
    code: string;
    status?: number;
    constructor(message: string, code = "ACCOUNT_MISSING", status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));

import { POST } from "@/app/api/products/route";

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const base = {
  name: "تيست صنف كمية ابتدائية",
  productType: "SPARE_PART",
  companyId: "company-a",
  purchasePrice: 100,
  quantity: 5,
};

describe("POST /api/products — opening quantity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "company-a" });
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.findProductWithSameName.mockResolvedValue(null);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company-a" });
    mocks.prisma.journalEntry.findMany.mockResolvedValue([]);
    mocks.tx.product.create.mockResolvedValue({ id: "p1", name: base.name, purchasePrice: 100 });
    mocks.tx.warehouse.findFirst.mockResolvedValue({ id: "w1", isMain: true });
    mocks.tx.warehouseInventory.upsert.mockResolvedValue({});
    mocks.tx.stockMovement.create.mockResolvedValue({});
    mocks.tx.account.findFirst.mockResolvedValue({ id: "acc-3900" });
    mocks.resolveAccountId.mockResolvedValue("acc-1200");
    mocks.postJournalEntry.mockResolvedValue("entry-1");
    mocks.auditTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(mocks.tx));
  });

  it("refuses to post an opening entry the accountant has not confirmed", async () => {
    const res = await post(base);
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data.code).toBe("OPENING_STOCK_CONFIRMATION_REQUIRED");
    expect(data.openingStock).toEqual({ quantity: 5, unitCost: 100, value: 500 });
    expect(mocks.tx.product.create).not.toHaveBeenCalled();
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("posts the opening entry once it is confirmed", async () => {
    const res = await post({ ...base, confirmOpeningStock: true });
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.id).toBe("p1");
    expect(mocks.postJournalEntry).toHaveBeenCalledTimes(1);
    const lines = mocks.postJournalEntry.mock.calls[0][1].lines;
    expect(lines).toEqual([
      { accountId: "acc-1200", debit: 500, credit: 0 },
      { accountId: "acc-3900", debit: 0, credit: 500 },
    ]);
  });

  it("refuses when the company's opening entry is already posted", async () => {
    mocks.prisma.journalEntry.findMany.mockImplementation(async (args: { where: { referenceType: string } }) =>
      args.where.referenceType === "OPENING_BALANCE" ? [{ id: "opening-1" }] : [],
    );

    const res = await post({ ...base, confirmOpeningStock: true });
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data.code).toBe("OPENING_ALREADY_POSTED");
    expect(mocks.tx.product.create).not.toHaveBeenCalled();
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("opens the door again after the opening entry is reversed", async () => {
    mocks.prisma.journalEntry.findMany.mockImplementation(async (args: { where: { referenceType: string } }) =>
      args.where.referenceType === "OPENING_BALANCE"
        ? [{ id: "opening-1" }]
        : [{ referenceId: "opening-1" }],
    );

    const res = await post({ ...base, confirmOpeningStock: true });
    expect(res.status).toBe(201);
  });

  it("still refuses an opening quantity with no cost to post", async () => {
    const res = await post({ ...base, purchasePrice: 0, confirmOpeningStock: true });
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.code).toBe("OPENING_STOCK_PRICE_REQUIRED");
    expect(mocks.tx.product.create).not.toHaveBeenCalled();
  });
});
