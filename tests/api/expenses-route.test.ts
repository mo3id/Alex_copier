import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    expense: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    expenseCategory: {
      findUnique: vi.fn(),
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
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    // A delete now leaves a row in the approvals log, so the fake needs the table.
    auditLog: { create: vi.fn(async () => ({ id: "log1" })) },
    $transaction: vi.fn(),
  },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  requireRole: vi.fn(),
  postTreasuryTransaction: vi.fn(),
  reverseTreasuryTransaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
  requireRole: mocks.requireRole,
}));
vi.mock("@/lib/prisma-errors", () => ({
  traceError: (_prefix: string, error: { code?: string }) =>
    error?.code === "P2025" ? 404 : error?.code === "P2002" ? 409 : error?.code === "P2003" ? 400 : 500,
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    reverseTreasuryTransaction: mocks.reverseTreasuryTransaction,
  };
});

import { GET, POST } from "@/app/api/expenses/route";
import { PUT, DELETE } from "@/app/api/expenses/[id]/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER" };
const salesUser = { id: "sales_1", role: "SALES_EMPLOYEE" };

function postRequest(body: object) {
  return new Request("http://localhost/api/expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function pathRequest(id: string, method: string, body: object | null) {
  return new Request(`http://localhost/api/expenses/${id}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === null ? undefined : JSON.stringify(body),
  });
}

function callPut(id: string, body: object) {
  return PUT(pathRequest(id, "PUT", body), { params: Promise.resolve({ id }) });
}

function callDelete(id: string) {
  return DELETE(pathRequest(id, "DELETE", null), { params: Promise.resolve({ id }) });
}

const validPayload = {
  companyId: "cmp_1",
  category: "ايجار",
  description: "ايجار شهر اغسطس",
  amount: 2500,
};

const createdExpense = {
  id: "exp_1",
  companyId: "cmp_1",
  category: "ايجار",
  description: "ايجار شهر اغسطس",
  amount: 2500,
  paidBy: gm.id,
  date: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  company: { id: "cmp_1", name: "الأولى" },
  payer: { id: gm.id, name: "مدير" },
};

describe("GET /api/expenses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 1.7: the list is now gated on the "finance" page, not just a session.
    mocks.requirePageAccess.mockResolvedValue(gm);
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });

  it("returns expenses with payer and company for authenticated users", async () => {
    mocks.requireAuth.mockResolvedValue(gm);
    mocks.prisma.expense.findMany.mockResolvedValue([createdExpense]);
    const res = await GET(new Request("http://localhost/api/expenses"));
    expect(res.status).toBe(200);
    expect((await res.json())[0].payer.name).toBe("مدير");
    expect(mocks.prisma.expense.findMany.mock.calls[0][0].orderBy).toBeDefined();
  });

  it("returns 403 for a signed-in user without the finance page", async () => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(salesUser);
    const res = await GET();

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("FORBIDDEN");
    expect(mocks.prisma.expense.findMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/expenses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "cmp_1" });
    mocks.prisma.expense.create.mockResolvedValue(createdExpense);
    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma));
    mocks.prisma.treasury.findFirst.mockResolvedValue(null);
    const treasury = {
      id: "tr1", companyId: "cmp_1", isActive: true, currency: "EGP", type: "CASH",
      currentBalance: 0, allowNegative: true,
    };
    mocks.prisma.treasury.findUnique.mockResolvedValue(treasury);
    mocks.prisma.treasury.upsert.mockResolvedValue(treasury);
    mocks.prisma.treasury.update.mockResolvedValue({ currentBalance: 0 });
    mocks.prisma.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.prisma.treasuryTransaction.create.mockImplementation(async (args: { data: object }) => ({
      id: "tx1", ...args.data,
    }));
  });

  it("returns 401 when unauthenticated and 403 without finance access", async () => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    expect((await POST(postRequest(validPayload))).status).toBe(401);

    mocks.requireAuth.mockResolvedValue(salesUser);
    expect((await POST(postRequest(validPayload))).status).toBe(403);
    expect(mocks.prisma.expense.create).not.toHaveBeenCalled();
  });

  it("rejects invalid data", async () => {
    for (const body of [
      { ...validPayload, amount: 0 },
      { ...validPayload, amount: "x" },
      { ...validPayload, category: "" },
      { ...validPayload, description: "" },
    ]) {
      const res = await POST(postRequest(body));
      expect(res.status).toBe(400);
    }
    expect(mocks.prisma.expense.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown companyId", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue(null);
    const res = await POST(postRequest(validPayload));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COMPANY_NOT_FOUND");
  });

  it("creates an expense with the actor as payer", async () => {
    const res = await POST(postRequest(validPayload));
    expect(res.status).toBe(201);
    const arg = mocks.prisma.expense.create.mock.calls[0][0];
    expect(arg.data.paidBy).toBe(gm.id);
    expect(arg.data.amount).toBe(2500);
    expect((await res.json()).payer.name).toBe("مدير");
  });

  it("accepts a category that belongs to the expense company", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat_1", companyId: "cmp_1" });
    const res = await POST(postRequest({ ...validPayload, categoryId: "cat_1" }));
    expect(res.status).toBe(201);
    expect(mocks.prisma.expense.create.mock.calls[0][0].data.categoryId).toBe("cat_1");
  });

  it("rejects a category that belongs to another company", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat_1", companyId: "cmp_other" });
    const res = await POST(postRequest({ ...validPayload, categoryId: "cat_1" }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("CATEGORY_COMPANY_MISMATCH");
    expect(mocks.prisma.expense.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown categoryId", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue(null);
    const res = await POST(postRequest({ ...validPayload, categoryId: "cat_missing" }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("CATEGORY_NOT_FOUND");
    expect(mocks.prisma.expense.create).not.toHaveBeenCalled();
  });
});

const baseExisting = {
  id: "exp_1",
  companyId: "cmp_1",
  amount: 2500,
  date: new Date("2026-01-05T00:00:00.000Z"),
  treasuryTransaction: null,
};

function mockTransaction() {
  mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma));
}

describe("PUT /api/expenses/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.prisma.expense.findUnique.mockResolvedValue(baseExisting);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "cmp_1" });
    mocks.prisma.expense.update.mockResolvedValue({ ...createdExpense, category: "كهرباء", amount: 999 });
    mocks.prisma.treasuryTransaction.update.mockResolvedValue({});
    mockTransaction();
  });

  it("returns 401 when unauthenticated and 403 without finance access", async () => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    expect((await callPut("exp_1", validPayload)).status).toBe(401);

    mocks.requireAuth.mockResolvedValue(salesUser);
    expect((await callPut("exp_1", validPayload)).status).toBe(403);
    expect(mocks.prisma.expense.update).not.toHaveBeenCalled();
  });

  it("returns 404 when the expense does not exist", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue(null);
    const res = await callPut("exp_missing", validPayload);
    expect(res.status).toBe(404);
    expect(mocks.prisma.expense.update).not.toHaveBeenCalled();
  });

  it("rejects invalid data", async () => {
    const res = await callPut("exp_1", { ...validPayload, amount: -5 });
    expect(res.status).toBe(400);
    expect(mocks.prisma.expense.update).not.toHaveBeenCalled();
  });

  it("rejects moving the expense to another company", async () => {
    const res = await callPut("exp_1", { ...validPayload, companyId: "cmp_other" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("EXPENSE_COMPANY_CHANGE_NOT_ALLOWED");
    expect(mocks.prisma.expense.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown companyId during update", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue(null);
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COMPANY_NOT_FOUND");
  });

  it("updates editable fields only when there is no voucher", async () => {
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(200);
    const arg = mocks.prisma.expense.update.mock.calls[0][0];
    expect(arg.where.id).toBe("exp_1");
    expect(arg.data).toEqual({
      categoryId: null,
      category: "ايجار",
      description: "ايجار شهر اغسطس",
      amount: 2500,
      date: baseExisting.date,
    });
    expect(arg.data.paidBy).toBeUndefined();
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("edits the live voucher in place for non-financial changes", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      treasuryTransaction: {
        id: "tx_1",
        partyType: "EXPENSE",
        investorId: null,
        voucherType: "PAYMENT",
        direction: "OUT",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
        treasuryId: "tr_1",
      },
    });
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(200);
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
    expect(mocks.prisma.treasuryTransaction.update).toHaveBeenCalledWith({
      where: { id: "tx_1" },
      data: {
        description: "مصروف (ايجار): ايجار شهر اغسطس",
        expenseCategoryId: null,
        transactionDate: baseExisting.date,
      },
    });
  });

  it("reverses and reposts a live voucher when the amount changes", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      treasuryTransaction: {
        id: "tx_1",
        partyType: "INVESTOR",
        investorId: "inv_1",
        voucherType: "PAYMENT",
        direction: "OUT",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
        treasuryId: "tr_1",
      },
    });
    mocks.prisma.treasuryTransaction.findUnique.mockResolvedValue({
      id: "tx_1",
      status: "POSTED",
      expenseId: "exp_1",
      treasuryId: "tr_1",
      direction: "OUT",
      voucherType: "PAYMENT",
      partyType: "INVESTOR",
      investorId: "inv_1",
    });
    const res = await callPut("exp_1", { ...validPayload, amount: 999, treasuryId: "tr_2" });
    expect(res.status).toBe(200);
    expect(mocks.prisma.treasuryTransaction.update).toHaveBeenCalledWith({
      where: { id: "tx_1" },
      data: { expenseId: null },
    });
    expect(mocks.reverseTreasuryTransaction).toHaveBeenCalledWith(expect.anything(), "tx_1", gm.id, "تعديل المصروف");
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        treasuryId: "tr_2",
        amount: 999,
        expenseId: "exp_1",
        partyType: "INVESTOR",
        investorId: "inv_1",
        skipSideEffects: true,
      }),
    );
  });

  it("rejects editing an amount on a non-posted voucher", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      treasuryTransaction: {
        id: "tx_1",
        partyType: "EXPENSE",
        investorId: null,
        voucherType: "PAYMENT",
        direction: "OUT",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
        treasuryId: "tr_1",
      },
    });
    mocks.prisma.treasuryTransaction.findUnique.mockResolvedValue({
      id: "tx_1",
      status: "DRAFT",
      expenseId: "exp_1",
      treasuryId: "tr_1",
      direction: "OUT",
      voucherType: "PAYMENT",
      partyType: "EXPENSE",
      investorId: null,
    });
    const res = await callPut("exp_1", { ...validPayload, amount: 999 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("TX_NOT_POSTED");
  });

  it("detaches a deleted voucher before updating the expense", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      treasuryTransaction: {
        id: "tx_1",
        partyType: "EXPENSE",
        investorId: null,
        voucherType: "PAYMENT",
        direction: "OUT",
        status: "POSTED",
        isDeleted: true,
        reversedTransactionId: null,
        treasuryId: "tr_1",
      },
    });
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(200);
    expect(mocks.prisma.treasuryTransaction.update).toHaveBeenCalledWith({
      where: { id: "tx_1" },
      data: { expenseId: null },
    });
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("maps Prisma FK errors to 400", async () => {
    mocks.prisma.expense.update.mockRejectedValue({ code: "P2003" });
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(400);
  });

  it("maps Prisma missing-record errors to 404", async () => {
    mocks.prisma.expense.update.mockRejectedValue({ code: "P2025" });
    const res = await callPut("exp_1", validPayload);
    expect(res.status).toBe(404);
  });

  it("rejects a category that belongs to another company", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat_1", companyId: "cmp_other" });
    const res = await callPut("exp_1", { ...validPayload, categoryId: "cat_1" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("CATEGORY_COMPANY_MISMATCH");
    expect(mocks.prisma.expense.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/expenses/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.prisma.expense.findUnique.mockResolvedValue({ id: "exp_1", treasuryTransaction: null });
    mocks.prisma.expense.deleteMany.mockResolvedValue({ count: 1 });
    mocks.prisma.treasuryTransaction.update.mockResolvedValue({});
    mockTransaction();
  });

  it("returns 401 when unauthenticated and 403 without finance access", async () => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    expect((await callDelete("exp_1")).status).toBe(401);

    mocks.requireAuth.mockResolvedValue(salesUser);
    expect((await callDelete("exp_1")).status).toBe(403);
    expect(mocks.prisma.expense.deleteMany).not.toHaveBeenCalled();
  });

  it("returns 404 when the expense does not exist", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue(null);
    expect((await callDelete("exp_missing")).status).toBe(404);
    expect(mocks.prisma.expense.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes an expense that has no voucher", async () => {
    const res = await callDelete("exp_1");
    expect(res.status).toBe(200);
    expect(mocks.prisma.expense.deleteMany).toHaveBeenCalledWith({ where: { id: "exp_1" } });
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("reverses a live posted voucher instead of deleting the expense directly", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      id: "exp_1",
      treasuryTransaction: {
        id: "tx_1",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      },
    });
    const res = await callDelete("exp_1");
    expect(res.status).toBe(200);
    expect(mocks.reverseTreasuryTransaction).toHaveBeenCalledWith(expect.anything(), "tx_1", gm.id, "حذف المصروف");
    expect(mocks.prisma.expense.deleteMany).not.toHaveBeenCalled();
  });

  it("detaches a deleted voucher then deletes the expense", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      id: "exp_1",
      treasuryTransaction: {
        id: "tx_1",
        status: "POSTED",
        isDeleted: true,
        reversedTransactionId: null,
      },
    });
    const res = await callDelete("exp_1");
    expect(res.status).toBe(200);
    expect(mocks.prisma.treasuryTransaction.update).toHaveBeenCalledWith({
      where: { id: "tx_1" },
      data: { expenseId: null },
    });
    expect(mocks.prisma.expense.deleteMany).toHaveBeenCalledWith({ where: { id: "exp_1" } });
  });
});
