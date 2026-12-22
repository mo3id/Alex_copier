import { describe, it, expect, vi, beforeEach } from "vitest";
import { payrollStatusLabel } from "@/lib/payroll-status";
import { reverseTreasuryTransaction } from "@/lib/treasury";

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  db: {
    treasuryTransaction: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      // The list is paged now, so the endpoint counts the filtered rows too.
      count: vi.fn().mockResolvedValue(0),
    },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn().mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" }),
}));
vi.mock("@/lib/company-scope", () => ({
  getTreasuryReadScope: vi.fn(() => ({ companyIds: ["c1"] })),
  resolveTreasuryListScope: vi.fn(() => ({ companyIds: ["c1"], forbidden: false })),
  resolveTreasuryTargetCompany: vi.fn((_actor: unknown, cid: string | null) => cid || "c1"),
  canActInTreasuryCompany: vi.fn(() => true),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { POST as POST_TX_ACTION } from "@/app/api/treasury/transactions/[id]/route";
import { GET as GET_TXS } from "@/app/api/treasury/transactions/route";

describe("T6/T9/T10/T11: Bug report fixes verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
  });

  it("T6 (BUG-06): POST /api/treasury/transactions/[id] reverse rejects empty reason with 400", async () => {
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue({ id: "tx-1", companyId: "c1" });

    const res = await POST_TX_ACTION(
      new Request("http://localhost/api/treasury/transactions/tx-1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reverse", reason: "   " }),
      }),
      { params: Promise.resolve({ id: "tx-1" }) },
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("REVERSE_REASON_REQUIRED");
  });

  it("T9 (BUG-09): payrollStatusLabel keeps payroll statuses distinct and consistent across screen and print", () => {
    const labels: Record<string, string> = {
      "payrollStatus.draft": "مسودة",
      "payrollStatus.calculated": "محسوب وجاهز للقفل",
      "payrollStatus.approved": "معتمد",
      "payrollStatus.locked": "مقفل",
    };
    const t = (key: string) => labels[key] ?? key;
    expect(payrollStatusLabel(t, "DRAFT")).toBe("مسودة");
    expect(payrollStatusLabel(t, "CALCULATED")).toBe("محسوب وجاهز للقفل");
    expect(payrollStatusLabel(t, "APPROVED")).toBe("معتمد");
    expect(payrollStatusLabel(t, "LOCKED")).toBe("مقفل");
  });

  it("T10 (BUG-10): recomputes balanceAfter on later rows after reversing an early voucher", async () => {
    const rows = [
      { id: "tx-1", direction: "IN", amount: 50, balanceAfter: 150 },
      { id: "tx-2", direction: "IN", amount: 30, balanceAfter: 999 },
      { id: "rev-1", direction: "OUT", amount: 50, balanceAfter: 949 },
    ];
    const updatedBalances: Record<string, number> = {};
    const tx = {
      treasuryTransaction: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({
            id: "tx-1",
            companyId: "c1",
            treasuryId: "tr-1",
            voucherNumber: "RCV-1",
            voucherType: "RECEIPT",
            direction: "IN",
            partyType: "OTHER",
            amount: 50,
            status: "POSTED",
            isDeleted: false,
            reversedTransactionId: null,
            transferGroupId: null,
          })
          .mockResolvedValueOnce(null),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue(rows),
        create: vi.fn().mockResolvedValue({ id: "rev-1" }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { balanceAfter: number } }) => {
          updatedBalances[where.id] = data.balanceAfter;
          return { id: where.id, balanceAfter: data.balanceAfter };
        }),
      },
      treasury: {
        findUnique: vi.fn().mockResolvedValue({
          id: "tr-1",
          companyId: "c1",
          isActive: true,
          allowNegative: true,
          openingBalance: 100,
          currentBalance: 180,
        }),
        update: vi.fn().mockResolvedValue({ currentBalance: 130 }),
      },
      journalEntry: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    };

    await reverseTreasuryTransaction(tx as never, "tx-1", "u1", "تصحيح");
    expect(updatedBalances["tx-2"]).toBe(180);
    expect(updatedBalances["rev-1"]).toBe(130);
  });

  it("T11 (BUG-11): summary cards count every posted voucher and leave transfers out", async () => {
    // A reversed voucher and its reversal are both real movements of cash: the
    // cards show 750 in and 750 out with a net of zero, the same figures the
    // treasury statement and the monthly report show. Hiding the pair made the
    // cards read 0 for a month the other screens reported as 750.
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([]);
    mocks.db.treasuryTransaction.groupBy.mockResolvedValue([
      { direction: "IN", _sum: { amount: 500 } },
      { direction: "OUT", _sum: { amount: 200 } },
    ]);

    const res = await GET_TXS(new Request("http://localhost/api/treasury/transactions?companyId=c1"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.summary).toEqual({ totalIn: 500, totalOut: 200, netFlow: 300 });

    const call = mocks.db.treasuryTransaction.groupBy.mock.calls[0][0] as { by: string[]; where: Record<string, unknown> };
    expect(call.by).toEqual(["direction"]);
    expect(call.where.voucherType).toEqual({ not: "TRANSFER" });
    expect(call.where.status).toBe("POSTED");
    expect(call.where).not.toHaveProperty("reversedTransactionId");
    expect(call.where).not.toHaveProperty("id");
  });
});

// These routes cache their reference lists through next/cache. In a unit test
// the cache is a pass-through, so the route reads the mocked database exactly
// as it did before, and the invalidation is a no-op call.
vi.mock("next/cache", () => ({
  unstable_cache: (load: unknown) => load,
  revalidateTag: vi.fn(),
}));
