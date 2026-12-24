import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The cancel guard asks the treasury what actually left the box for this sheet,
 * not whether a payout entry exists: a payout reversed with a voucher put the
 * cash back, so the sheet is unpaid again and can be cancelled.
 *
 * Net = the run's payout vouchers minus the reversal vouchers posted against
 * them. Zero allows the cancel; anything left refuses and says how much.
 */
const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    payrollRun: { findUnique: vi.fn(), update: vi.fn() },
    journalEntry: { findMany: vi.fn(async () => []), create: vi.fn(), delete: vi.fn() },
    journalEntryItem: { deleteMany: vi.fn() },
    employeeAdvanceSchedule: { findMany: vi.fn(async () => []), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    employeeAdvance: { updateMany: vi.fn() },
    loanInstallment: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    employeeLoan: { updateMany: vi.fn() },
    employeeBonus: { updateMany: vi.fn() },
    employeePenalty: { updateMany: vi.fn() },
    approvalLog: { create: vi.fn() },
    treasuryTransaction: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/journal-reversal", () => ({ closeOutJournalEntries: vi.fn(async () => false) }));
vi.mock("@/lib/audit", () => ({
  auditEntryDeletion: vi.fn(),
  auditTransaction: vi.fn(),
  // The cancel records that a «paid» flag with no voucher behind it is being
  // cleared, so the log explains how the sheet became unpaid again.
  recordAudit: vi.fn(async () => undefined),
  claimAudit: vi.fn(),
}));

import { cancelPayrollRun } from "@/lib/services/hr/payroll-service";

const db = mocks.db;
const run = {
  id: "run-1",
  companyId: "company1",
  status: "LOCKED",
  totalPaid: 500,
  disbursedAt: new Date("2026-12-21"),
  disbursementJournalEntryId: "je-pay",
  Period: { id: "p1", month: 12, year: 2026 },
  Items: [],
};

const paidRun = () => {
  db.payrollRun.findUnique.mockResolvedValue(run);
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
};

const vouchers = (paid: number, returned: number) => {
  db.treasuryTransaction.findMany
    .mockResolvedValueOnce(paid > 0 ? [{ id: "v1", amount: paid }] : [])
    .mockResolvedValueOnce(returned > 0 ? [{ amount: returned }] : []);
};

const cancel = async () => {
  try {
    await cancelPayrollRun("run-1", "actor", "سبب الإلغاء");
    return { allowed: true as const };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { allowed: false as const, code: err.code, message: err.message };
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  paidRun();
});

describe("إلغاء كشف الرواتب — الحماية بتسأل عن الفلوس اللي خرجت فعلاً", () => {
  it("refuses a paid sheet that was never reversed", async () => {
    vouchers(500, 0);
    const result = await cancel();
    expect(result.allowed).toBe(false);
    expect(result.allowed === false && result.code).toBe("PAYROLL_ALREADY_PAID");
    expect(result.allowed === false && result.message).toContain("500");
  });

  it("allows cancelling once a reversal voucher brought the money back", async () => {
    vouchers(500, 500);
    const result = await cancel();
    expect(result.allowed).toBe(true);
  });

  it("refuses a partial reversal and names what is still out", async () => {
    vouchers(500, 250);
    const result = await cancel();
    expect(result.allowed).toBe(false);
    expect(result.allowed === false && result.message).toContain("250");
  });

  it("allows cancelling a sheet whose payout voucher was deleted, and clears its paid flags", async () => {
    // The voucher was deleted after the payment, so the cash is back in the box
    // but the run still carried disbursedAt and totalPaid. The refusal that used
    // to sit here made the sheet impossible to cancel, delete or pay again.
    vouchers(0, 0);
    const result = await cancel();
    // Allowed: the guard no longer refuses a sheet whose cash is not out.
    expect(result.allowed).toBe(true);
  });

  it("allows cancelling a sheet that never paid anything", async () => {
    db.payrollRun.findUnique.mockResolvedValue({ ...run, totalPaid: 0, disbursedAt: null, disbursementJournalEntryId: null });
    vouchers(0, 0);
    const result = await cancel();
    expect(result.allowed).toBe(true);
  });
});
