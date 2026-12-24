import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    treasury: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    treasuryTransaction: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    account: { findFirst: vi.fn(async () => ({ id: "acc-1", code: "1001" })) },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    journalEntry: {
      create: vi.fn(async () => ({ id: "je-1" })),
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customerPayment: { create: vi.fn() },
    supplier: { findUnique: vi.fn() },
    supplierPayment: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };

  return {
    prisma: {
      company: { findUnique: vi.fn() },
      treasury: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
      // The vouchers a delete would take with it: empty unless a test says
      // otherwise, so no test writes a change-log row by accident.
      treasuryTransaction: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) },
      $transaction: vi.fn(),
    },
    tx,
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    requireAction: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (fn: unknown) => fn,
}));
vi.mock("@/lib/payment-status", () => ({
  getEffectiveTotal: vi.fn(),
  recalculatePaymentStatus: vi.fn(),
}));

import { GET as getTreasuries, POST as createTreasury } from "@/app/api/treasury/route";
import { DELETE as deleteTreasury } from "@/app/api/treasury/[id]/route";
import { postTreasuryTransaction, postTreasuryTransfer, validateTreasuryForCompany } from "@/lib/treasury";

const gmUser = { id: "user-gm", role: "GENERAL_MANAGER", companyId: "company1" };
const scopedUser = { id: "user-acc", role: "COMPANY_MANAGER", companyId: "company1" };

describe("treasury company scoping, shared treasury, and deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(
      async (cb: (tx: typeof mocks.tx) => Promise<unknown>) => cb(mocks.tx),
    );
  });

  it("GET /api/treasury returns both shared and company treasuries when no companyId is passed", async () => {
    mocks.requirePageAccess.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findMany.mockResolvedValue([
      { id: "tr-shared", companyId: null, name: "الخزينة الرئيسية لكل الشركات" },
      { id: "tr-c3", companyId: "company3", name: "خزينة شركة القطاعي" },
    ]);

    const res = await getTreasuries(new Request("http://localhost/api/treasury"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            {},
            { isActive: true },
          ]),
        },
      }),
    );
  });

  it("GET /api/treasury scopes strictly to requested company unless includeShared=true", async () => {
    mocks.requirePageAccess.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findMany.mockResolvedValue([]);

    await getTreasuries(new Request("http://localhost/api/treasury?companyId=company3"));
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { companyId: "company3" },
            { isActive: true },
          ]),
        },
      }),
    );

    await getTreasuries(new Request("http://localhost/api/treasury?companyId=company3&includeShared=true"));
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { OR: [{ companyId: "company3" }, { companyId: null }] },
            { isActive: true },
          ]),
        },
      }),
    );
  });

  it("POST /api/treasury rejects cross-company creation with 403 instead of silently rewriting companyId", async () => {
    mocks.requireAction.mockResolvedValue(scopedUser);

    const res = await createTreasury(
      new Request("http://localhost/api/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: "company3", name: "خزينة القطاعي" }),
      }),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY_FORBIDDEN");
    expect(mocks.tx.treasury.create).not.toHaveBeenCalled();
  });

  it("POST /api/treasury allows a group manager to create a shared (all-companies) treasury", async () => {
    mocks.requireAction.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findFirst.mockResolvedValue(null);
    mocks.tx.treasury.create.mockResolvedValue({
      id: "tr-shared",
      companyId: null,
      code: "GROUP-MAIN",
      name: "الخزينة الرئيسية لكل الشركات",
    });

    const res = await createTreasury(
      new Request("http://localhost/api/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: null,
          name: "الخزينة الرئيسية لكل الشركات",
          code: "GROUP-MAIN",
          isDefault: true,
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(mocks.tx.treasury.updateMany).toHaveBeenCalledWith({
      where: { companyId: null, isDefault: true },
      data: { isDefault: false },
    });
    expect(mocks.tx.treasury.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: null, code: "GROUP-MAIN", isDefault: true }),
      }),
    );
  });

  it("refuses to delete the default treasury, whatever the screen sends", async () => {
    // A wrong id once reached this route and removed the default treasury, which
    // is the box every screen posts to when nobody picks one.
    mocks.requireAction.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findUnique.mockResolvedValue({
      id: "tr-default",
      name: "خزينة شركة الجملة آلات",
      companyId: "company1",
      isDefault: true,
      _count: { transactions: 0 },
    });

    const res = await deleteTreasury(
      new Request("http://localhost/api/treasury/tr-default?force=true", { method: "DELETE" }),
      { params: Promise.resolve({ id: "tr-default" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("DEFAULT_TREASURY_PROTECTED");
    expect(String(body.error)).toContain("خزينة شركة الجملة آلات");
    expect(mocks.prisma.treasury.delete).not.toHaveBeenCalled();
  });

  it("writes what the cascade removes to the change log before deleting", async () => {
    // The relation cascades, so a cancelled voucher's row disappears with the
    // treasury. The change log keeps its number, kind, amount, state, date and
    // company, so the delete leaves a trace even though the row does not.
    mocks.requireAction.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findUnique.mockResolvedValue({
      id: "tr-test-2",
      name: "تيست 2 خزنة 24/12",
      code: "CASH-7297-KY",
      companyId: "company1",
      _count: { transactions: 0 },
    });
    mocks.prisma.treasuryTransaction.findMany.mockResolvedValue([
      {
        voucherNumber: "TRF-2026-0002",
        voucherType: "TRANSFER",
        direction: "OUT",
        amount: 500,
        status: "CANCELLED",
        transactionDate: new Date("2026-12-24"),
        companyId: "company1",
        description: "تحويل ملغي",
      },
    ]);
    mocks.prisma.treasury.delete.mockResolvedValue({ id: "tr-test-2" });

    const res = await deleteTreasury(
      new Request("http://localhost/api/treasury/tr-test-2", { method: "DELETE" }),
      { params: Promise.resolve({ id: "tr-test-2" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.prisma.auditLog.create).toHaveBeenCalledTimes(1);
    const row = mocks.prisma.auditLog.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ entity: "Treasury", action: "DELETE", entityId: "tr-test-2" });
    const before = row.before as { deletedRecords: Array<{ voucherNumber: string; amount: number; status: string }>; deletedCount: number };
    expect(before.deletedCount).toBe(1);
    expect(before.deletedRecords[0]).toMatchObject({ voucherNumber: "TRF-2026-0002", amount: 500, status: "CANCELLED" });
    // The log is written before the treasury goes, not after.
    expect(mocks.prisma.auditLog.create.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.prisma.treasury.delete.mock.invocationCallOrder[0],
    );
  });

  it("tells the screen how many vouchers still move money, not how many ever existed", async () => {
    // `_count.transactions` counts cancelled and deleted vouchers too, and a
    // screen that refused a delete on that number could never remove an empty
    // treasury — it showed «فيها 17 حركة سارية» for a treasury with 0 balance and
    // no visible voucher.
    mocks.requirePageAccess.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findMany.mockResolvedValue([
      { id: "tr-1", name: "خزينة فارغة", companyId: "company1", _count: { transactions: 9 } },
      { id: "tr-2", name: "خزينة فيها حركة", companyId: "company1", _count: { transactions: 3 } },
    ]);
    mocks.prisma.treasuryTransaction.groupBy.mockResolvedValue([{ treasuryId: "tr-2", _count: { _all: 1 } }]);

    const res = await getTreasuries(new Request("http://localhost/api/treasury?includeInactive=true"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; activeTransactionsCount: number }>;
    expect(body.find((row) => row.id === "tr-1")?.activeTransactionsCount).toBe(0);
    expect(body.find((row) => row.id === "tr-2")?.activeTransactionsCount).toBe(1);
    // The count only looks at vouchers that still move money.
    expect(mocks.prisma.treasuryTransaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isDeleted: false, status: { not: "CANCELLED" } }),
      }),
    );
  });

  it("deletes a treasury whose only voucher is cancelled or soft-deleted", async () => {
    // A treasury with a zero balance and one cancelled voucher was impossible to
    // delete: the guard counted history as live movement and said «فيها 1 حركة
    // سارية» while the voucher list showed none.
    mocks.requireAction.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findUnique.mockResolvedValue({
      id: "tr-test-2",
      companyId: "company1",
      _count: { transactions: 0 },
    });
    mocks.prisma.treasury.delete.mockResolvedValue({ id: "tr-test-2" });

    const res = await deleteTreasury(
      new Request("http://localhost/api/treasury/tr-test-2?force=true", { method: "DELETE" }),
      { params: Promise.resolve({ id: "tr-test-2" }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: true });
    expect(mocks.prisma.treasury.delete).toHaveBeenCalledWith({ where: { id: "tr-test-2" } });
    // The count the guard reads excludes cancelled and soft-deleted vouchers.
    const countWhere = mocks.prisma.treasury.findUnique.mock.calls.at(-1)?.[0]?.include?._count?.select?.transactions?.where;
    expect(countWhere).toMatchObject({ isDeleted: false, status: { not: "CANCELLED" } });
  });

  it("DELETE /api/treasury/[id] refuses force=true with 409 TREASURY_HAS_LIVE_VOUCHERS when live transactions exist", async () => {
    mocks.requireAction.mockResolvedValue(gmUser);
    mocks.prisma.treasury.findUnique.mockResolvedValue({
      id: "tr-1",
      companyId: "company1",
      _count: { transactions: 3 },
    });

    const res = await deleteTreasury(
      new Request("http://localhost/api/treasury/tr-1?force=true", { method: "DELETE" }),
      { params: Promise.resolve({ id: "tr-1" }) },
    );

    // Intentionally refused so live vouchers are never orphaned behind a deleted treasury.
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("TREASURY_HAS_LIVE_VOUCHERS");
    expect(mocks.prisma.treasury.delete).not.toHaveBeenCalled();
  });

  it("allows posting transactions and transfers against a shared (companyId=null) treasury", async () => {
    mocks.tx.treasury.findFirst.mockResolvedValue({ id: "tr-shared" });
    await expect(
      validateTreasuryForCompany(mocks.tx as never, "tr-shared", "company3"),
    ).resolves.toBe("tr-shared");

    mocks.tx.treasury.findUnique
      .mockResolvedValueOnce({
        id: "tr-shared",
        companyId: null,
        isActive: true,
        allowNegative: true,
        currentBalance: 1000,
        currency: "EGP",
      });
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.tx.treasury.update.mockResolvedValue({ currentBalance: 1500 });
    mocks.tx.treasuryTransaction.create.mockResolvedValue({ id: "tx-1" });

    await expect(
      postTreasuryTransaction(mocks.tx as never, {
        companyId: "company3",
        treasuryId: "tr-shared",
        direction: "IN",
        voucherType: "RECEIPT",
        amount: 500,
        description: "تحصيل عام",
        partyType: "OTHER",
        createdBy: "user-gm",
      }),
    ).resolves.toEqual({ id: "tx-1" });

    mocks.tx.treasury.findUnique
      .mockResolvedValueOnce({ id: "tr-shared", name: "الخزينة الرئيسية لكل الشركات", companyId: null })
      .mockResolvedValueOnce({ id: "tr-c3", name: "خزينة القطاعي", companyId: "company3" })
      .mockResolvedValueOnce({
        id: "tr-shared",
        companyId: null,
        isActive: true,
        allowNegative: true,
        currentBalance: 1500,
        currency: "EGP",
      })
      .mockResolvedValueOnce({
        id: "tr-c3",
        companyId: "company3",
        isActive: true,
        allowNegative: true,
        currentBalance: 0,
        currency: "EGP",
      });
    mocks.tx.treasury.update
      .mockResolvedValueOnce({ currentBalance: 1200 })
      .mockResolvedValueOnce({ currentBalance: 300 });
    mocks.tx.treasuryTransaction.create
      .mockResolvedValueOnce({ id: "tx-out" })
      .mockResolvedValueOnce({ id: "tx-in" });

    await expect(
      postTreasuryTransfer(mocks.tx as never, {
        companyId: "company3",
        fromTreasuryId: "tr-shared",
        toTreasuryId: "tr-c3",
        amount: 300,
        createdBy: "user-gm",
      }),
    ).resolves.toEqual({ outTx: { id: "tx-out" }, inTx: { id: "tx-in" } });
  });

  it("lets a manager with explicit companyAccessIds see all granted companies plus shared treasuries", async () => {
    const multiCompanyUser = {
      id: "user-hatem",
      role: "COMPANY_MANAGER",
      companyId: "company1",
      companyAccessIds: ["company1", "company2", "company3"],
    };
    mocks.requirePageAccess.mockResolvedValue(multiCompanyUser);
    mocks.prisma.treasury.findMany.mockResolvedValue([]);

    const resAll = await getTreasuries(new Request("http://localhost/api/treasury"));
    expect(resAll.status).toBe(200);
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            {
              OR: [
                { companyId: { in: ["company1", "company2", "company3"] } },
                { companyId: null },
              ],
            },
            { isActive: true },
          ]),
        },
      }),
    );

    const resC3 = await getTreasuries(new Request("http://localhost/api/treasury?companyId=company3"));
    expect(resC3.status).toBe(200);
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { companyId: "company3" },
            { isActive: true },
          ]),
        },
      }),
    );

    mocks.requireAction.mockResolvedValue(multiCompanyUser);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company3" });
    mocks.prisma.treasury.findFirst.mockResolvedValue(null);
    mocks.tx.treasury.create.mockResolvedValue({ id: "tr-c3-new", companyId: "company3" });

    const resCreate = await createTreasury(
      new Request("http://localhost/api/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: "company3", name: "خزينة القطاعي" }),
      }),
    );
    expect(resCreate.status).toBe(201);
    expect(mocks.tx.treasury.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: "company3" }),
      }),
    );
  });
});
