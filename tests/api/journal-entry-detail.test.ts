import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ت8: a single journal entry on its own. The journal list shows every entry
 * expanded, but there was no way to open one entry by itself, see who posted it
 * and when, or print just that entry. These tests cover the entryId branch that
 * feeds the detail panel and the single-entry print.
 */

const mocks = vi.hoisted(() => ({
  prisma: {
    journalEntry: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    journalEntryItem: { aggregate: vi.fn() },
    approvalLog: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  },
  requirePageAccess: vi.fn(),
  requireAuth: vi.fn(),
  resolveCompanyId: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/company-scope", () => ({ resolveCompanyId: mocks.resolveCompanyId }));

import { GET } from "@/app/api/accounting/journal/route";

const actor = { id: "user_1", role: "ACCOUNTANT", companyId: "cmp_1" };

const entry = {
  id: "je_1",
  entryNumber: "JE-2026-0001",
  date: new Date("2026-12-22T22:00:00.000Z"),
  description: "أرصدة افتتاحية",
  referenceType: "OpeningBalance",
  referenceId: "ob_1",
  isVerified: true,
  createdAt: new Date("2026-12-22T22:05:00.000Z"),
  items: [
    { debit: 666550, credit: 0, account: { code: "3900", name: "أرصدة افتتاحية" } },
    { debit: 0, credit: 711000, account: { code: "2001", name: "الدائنون" } },
    { debit: 44450, credit: 0, account: { code: "1100", name: "المدينون" } },
  ],
};

function call(query: string) {
  return GET(new Request(`http://localhost/api/accounting/journal?${query}`));
}

describe("GET /api/accounting/journal?entryId=", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.resolveCompanyId.mockReturnValue("cmp_1");
    mocks.prisma.journalEntry.findFirst.mockResolvedValue(entry);
    mocks.prisma.approvalLog.findFirst.mockResolvedValue({
      action: "CREATE",
      createdAt: new Date("2026-12-22T22:06:00.000Z"),
      user: { name: "حاتم" },
    });
  });

  it("returns one entry with its lines, its totals and who posted it", async () => {
    const res = await call("companyId=cmp_1&entryId=je_1");
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.entry.entryNumber).toBe("JE-2026-0001");
    expect(body.entry.items).toHaveLength(3);
    expect(body.entry.items[0].account).toEqual({ code: "3900", name: "أرصدة افتتاحية" });
    expect(body.entry.totalDebit).toBe(711000);
    expect(body.entry.totalCredit).toBe(711000);
    expect(body.entry.postedBy).toBe("حاتم");
    expect(body.entry.postedAt).toBe("2026-12-22T22:06:00.000Z");
  });

  it("says so plainly when an entry belongs to another company", async () => {
    mocks.prisma.journalEntry.findFirst.mockResolvedValue(null);

    const res = await call("companyId=cmp_1&entryId=je_from_another_company");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.code).toBe("ENTRY_NOT_FOUND");

    // The company scope is part of the lookup, not a filter applied afterwards.
    expect(mocks.prisma.journalEntry.findFirst.mock.calls[0][0].where).toEqual({
      id: "je_from_another_company",
      companyId: "cmp_1",
    });
  });

  it("does not invent a poster when the entry came from a document", async () => {
    mocks.prisma.approvalLog.findFirst.mockResolvedValue(null);

    const res = await call("companyId=cmp_1&entryId=je_1");
    const body = await res.json();
    expect(body.entry.postedBy).toBeNull();
    expect(body.entry.postedAt).toBeNull();
  });

  it("still needs a company before it will open anything", async () => {
    mocks.resolveCompanyId.mockReturnValue(null);

    const res = await call("entryId=je_1");
    expect(res.status).toBe(400);
    expect(mocks.prisma.journalEntry.findFirst).not.toHaveBeenCalled();
  });
});
