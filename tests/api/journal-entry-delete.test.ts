import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const calls: string[] = [];
  const tx = {
    journalEntryItem: {
      deleteMany: vi.fn(async () => {
        calls.push("items.deleteMany");
        return { count: 2 };
      }),
    },
    journalEntry: {
      delete: vi.fn(async () => {
        calls.push("entry.delete");
        return { id: "e1" };
      }),
    },
  };
  return {
    calls,
    tx,
    prisma: { journalEntry: { findUnique: vi.fn() } },
    requireAuth: vi.fn(),
    canViewCompanyReport: vi.fn(() => true),
    recordAudit: vi.fn(async () => {
      calls.push("recordAudit");
    }),
    claimAudit: vi.fn(),
    auditTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      calls.push("auditTransaction");
      return fn(tx);
    }),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/company-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/company-scope")>();
  return { ...actual, canViewCompanyReport: mocks.canViewCompanyReport };
});
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  claimAudit: mocks.claimAudit,
  recordAudit: mocks.recordAudit,
}));

import { DELETE } from "@/app/api/accounting/journal/[id]/route";

const req = (body?: unknown) =>
  new Request("http://localhost/api/accounting/journal/e1", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const params = { params: Promise.resolve({ id: "e1" }) };

const entry = {
  id: "e1",
  entryNumber: "JE-000042",
  date: new Date("2026-12-20T00:00:00.000Z"),
  description: "قيد افتتاحي — صنف مؤرشف",
  referenceType: null,
  referenceId: null,
  companyId: "company-a",
  company: { name: "Alex Copier", nameAr: "أليكس كوبير" },
  items: [
    { debit: 1200, credit: 0, account: { code: "1101", name: "آلات" } },
    { debit: 0, credit: 1200, account: { code: "3101", name: "رأس المال" } },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.calls.length = 0;
  mocks.prisma.journalEntry.findUnique.mockResolvedValue(entry);
  mocks.requireAuth.mockResolvedValue({ id: "u1", name: "عمرو المحاسب", role: "ACCOUNTANT", companyId: "company-a" });
  mocks.canViewCompanyReport.mockReturnValue(true);
});

describe("DELETE /api/accounting/journal/[id]", () => {
  it("refuses a role that does not own the books", async () => {
    mocks.requireAuth.mockResolvedValue({ id: "u2", name: "بائع", role: "SALES", companyId: "company-a" });
    const res = await DELETE(req({ reason: "قيد تيست" }), params);
    expect(res.status).toBe(403);
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
    expect(mocks.tx.journalEntry.delete).not.toHaveBeenCalled();
  });

  it("refuses a delete with no reason", async () => {
    const res = await DELETE(req({ reason: "  " }), params);
    expect(res.status).toBe(400);
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
    expect(mocks.tx.journalEntry.delete).not.toHaveBeenCalled();
  });

  it("refuses an entry that belongs to another company", async () => {
    mocks.canViewCompanyReport.mockReturnValue(false);
    const res = await DELETE(req({ reason: "قيد تيست مكرر" }), params);
    expect(res.status).toBe(403);
    expect(mocks.tx.journalEntry.delete).not.toHaveBeenCalled();
  });

  it("answers 404 for an entry that is already gone", async () => {
    mocks.prisma.journalEntry.findUnique.mockResolvedValue(null);
    const res = await DELETE(req({ reason: "قيد تيست مكرر" }), params);
    expect(res.status).toBe(404);
    expect(mocks.recordAudit).not.toHaveBeenCalled();
  });

  it("writes the whole entry into the audit log before the rows go", async () => {
    const res = await DELETE(req({ reason: "قيد ناتج عن صنف مؤرشف — سجل تيست" }), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: true, entryNumber: "JE-000042" });

    // The log row comes first: if the delete failed, the log must not exist,
    // and if the log failed, nothing may be deleted.
    expect(mocks.calls).toEqual(["auditTransaction", "recordAudit", "items.deleteMany", "entry.delete"]);

    const logged = mocks.recordAudit.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(logged[1]).toMatchObject({ entity: "JournalEntry", entityId: "e1", action: "DELETE" });
    expect(logged[1].before).toMatchObject({
      entryNumber: "JE-000042",
      description: "قيد افتتاحي — صنف مؤرشف",
      total: 1200,
      company: "أليكس كوبير",
      reason: "قيد ناتج عن صنف مؤرشف — سجل تيست",
    });
    // Every account and amount, so the log alone can rebuild the entry.
    expect((logged[1].before as { lines: unknown[] }).lines).toEqual([
      { account: "1101 آلات", debit: 1200, credit: 0 },
      { account: "3101 رأس المال", debit: 0, credit: 1200 },
    ]);
    expect(mocks.claimAudit).toHaveBeenCalledWith("JournalEntry");
    expect(mocks.tx.journalEntryItem.deleteMany).toHaveBeenCalledWith({ where: { journalEntryId: "e1" } });
  });
});
