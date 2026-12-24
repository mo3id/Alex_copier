import { beforeEach, describe, expect, it, vi } from "vitest";
import { idempotentRecordId } from "@/lib/treasury";

/**
 * Two clicks on «تسجيل وطلب السلفة» must make one advance, not two. The form
 * sends a client request id, and the service derives the advance's own id from
 * it — so the same request finds the advance it already made instead of writing
 * a second one.
 */
const mocks = vi.hoisted(() => {
  const advances = new Map<string, Record<string, unknown>>();
  const db: Record<string, any> = {
    employeeAdvance: {
      findUnique: vi.fn(async ({ where }: any) => advances.get(where.id) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: data.id, ...data };
        advances.set(data.id, row);
        return row;
      }),
    },
    employee: { findUnique: vi.fn(async () => ({ id: "emp-1", companyId: "co1", baseSalary: 5000 })) },
    $transaction: vi.fn(),
  };
  return { db, advances, getCompanyHrSettings: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (tx: unknown) => unknown) => fn(mocks.db),
  auditEntryDeletion: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/treasury", async (original) => {
  const actual = await original<typeof import("@/lib/treasury")>();
  return { ...actual, postTreasuryTransaction: vi.fn(), requireCompanyTreasury: vi.fn() };
});
vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  getCompanyHrSettings: mocks.getCompanyHrSettings,
  validatePayrollAccountMapping: vi.fn(),
  DEFAULT_TAX_BRACKETS: [],
}));

const { requestAdvance } = await import("@/lib/services/hr/loan-advance-service");

describe("the same advance request twice makes one advance", () => {
  beforeEach(() => {
    mocks.advances.clear();
    mocks.db.employeeAdvance.create.mockClear();
    mocks.getCompanyHrSettings.mockResolvedValue({ maxAdvancePercentOfSalary: 50 });
  });

  it("returns the advance it already made instead of writing a second one", async () => {
    const request = {
      companyId: "co1",
      employeeId: "emp-1",
      amount: 200,
      deductMonth: 12,
      deductYear: 2026,
      requestDate: "2026-12-24",
      clientRequestId: "req-abc",
    };
    // The advance the first click would have written.
    mocks.advances.set(idempotentRecordId("adv", "co1", "req-abc"), {
      id: idempotentRecordId("adv", "co1", "req-abc"),
      amount: 200,
      Employee: { id: "emp-1" },
    });

    const result = (await requestAdvance(request as never)) as { id: string };
    expect(result.id).toBe(idempotentRecordId("adv", "co1", "req-abc"));
    expect(mocks.db.employeeAdvance.create).not.toHaveBeenCalled();
  });

  it("derives the same id for the same request and a different one for another", () => {
    expect(idempotentRecordId("adv", "co1", "req-abc")).toBe(idempotentRecordId("adv", "co1", "req-abc"));
    expect(idempotentRecordId("adv", "co1", "req-abc")).not.toBe(idempotentRecordId("adv", "co1", "req-xyz"));
  });
});
