import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { expense: { findUnique: vi.fn() }, company: { findUnique: vi.fn() } },
  requirePageAccess: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: mocks.requireAuth,
  requireAction: vi.fn(async () => ({ id: "u1", role: "ACCOUNTANT" })),
}));

import { GET } from "@/app/api/expenses/[id]/print/route";

const expense = {
  id: "exp-1",
  companyId: "company1",
  category: "ورشة",
  description: "شراء قطع غيار للورشة",
  amount: 1250,
  accountCode: null,
  date: new Date("2026-12-24T09:00:00Z"),
  company: { id: "company1", name: "Jomla", nameAr: "شركة الجملة", address: null, phone: null, taxNumber: null, logoUrl: null },
  treasury: { name: "خزينة شركة الجملة آلات" },
  payer: { name: "مؤمن" },
  expenseCategory: { name: "ورشة" },
  treasuryTransaction: { voucherNumber: "PAY-2026-0009", transactionDate: new Date("2026-12-24T09:00:00Z"), status: "POSTED" },
};

describe("expense print document", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.requireAuth.mockResolvedValue({ id: "u1" });
    mocks.db.expense.findUnique.mockResolvedValue(expense);
  });

  it("serves the expense voucher as HTML (the path the screen calls)", async () => {
    // The screen fetched /api/expenses/<id>/print and that route never existed:
    // every expense print answered 404 and the button showed a failure toast.
    const res = await GET(new Request("http://localhost/api/expenses/exp-1/print"), {
      params: Promise.resolve({ id: "exp-1" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("PAY-2026-0009");
    expect(html).toContain("1,250");
  });

  it("answers 404 for a missing expense instead of a blank page", async () => {
    mocks.db.expense.findUnique.mockResolvedValue(null);
    const res = await GET(new Request("http://localhost/api/expenses/nope/print"), {
      params: Promise.resolve({ id: "nope" }),
    });
    expect(res.status).toBe(404);
  });
});
