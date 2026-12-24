import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The expense preview shows the numbers the save will write, because it runs the
 * save's own service (createExpensesInTx) inside a transaction that is rolled
 * back. These tests hold the two properties that make that safe: the service is
 * called with the body the save would use, and the transaction is always
 * aborted.
 */

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  auth: vi.fn(),
  transaction: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.action, requireAuth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("@/lib/expenses/create-expenses", () => ({ createExpensesInTx: mocks.create }));

import { POST } from "@/app/api/expenses/preview/route";

const tx = {
  treasury: {
    findUnique: vi.fn(async () => ({ id: "t1", name: "خزينة القطاعي", currentBalance: 900 })),
    findFirst: vi.fn(async () => ({ id: "t1", name: "خزينة القطاعي", currentBalance: 900 })),
  },
  journalEntry: {
    findMany: vi.fn(async () => [
      {
        entryNumber: "JE-EXP-TEST",
        items: [
          { debit: 150, credit: 0, account: { name: "مصروفات" } },
          { debit: 0, credit: 150, account: { name: "الخزينة" } },
        ],
      },
    ]),
  },
};

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/expenses/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/expenses/preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.action.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] });
    mocks.create.mockResolvedValue({ rows: [{ id: "e1", amount: 150 }] });
  });

  it("runs the save's service and always rolls back", async () => {
    let committed = false;
    let aborted = false;
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        const result = await fn(tx);
        committed = true;
        return result;
      } catch (error) {
        aborted = true;
        throw error;
      }
    });

    const res = await post({
      companyId: "company1",
      treasuryId: "t1",
      items: [{ categoryId: "cat1", amount: 150, description: "إيجار" }],
    });

    expect(res.status).toBe(200);
    expect(aborted).toBe(true);
    expect(committed).toBe(false);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ companyId: "company1", treasuryId: "t1" });
  });

  it("reports the treasury before and after, the total, and the entry", async () => {
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        return await fn(tx);
      } catch (error) {
        if ((error as Error).message !== "PREVIEW_ROLLBACK") throw error;
        return undefined;
      }
    });

    const res = await post({
      companyId: "company1",
      treasuryId: "t1",
      items: [{ categoryId: "cat1", amount: 150, description: "إيجار" }],
    });
    const body = await res.json();

    expect(body.kind).toBe("مصروف");
    const treasury = body.effects.find((line: { label: string }) => line.label.includes("خزينة القطاعي"));
    expect(treasury).toMatchObject({ before: 900 });
    expect(body.journal).toMatchObject({ label: "قيد يومية جديد — JE-EXP-TEST", total: 150 });
  });
});
