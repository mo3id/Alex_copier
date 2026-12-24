import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pageAccess: vi.fn(),
  auth: vi.fn(),
  companies: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.pageAccess,
  requireAuth: mocks.auth,
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    company: { findMany: mocks.companies },
  },
}));

// The reference cache is a data-cache wrapper; in a test it just runs the read.
vi.mock("@/lib/reference-cache", () => ({
  REFERENCE_TAGS: { companies: "companies" },
  cachedReference: (_key: unknown, _tag: unknown, read: () => Promise<unknown>) => read(),
  invalidateReference: vi.fn(),
}));

import { GET } from "@/app/api/companies/route";

const call = (query = "") => GET(new Request(`http://localhost/api/companies?${query}`));

/**
 * A sales employee scoped to one company could not create an invoice at all:
 * `/api/companies` answered 403 because the plain picker list sat behind the
 * companies page, so the dropdown was empty and the treasury and warehouse
 * fields never enabled. The list carries no financial figures; any signed-in
 * user may read it, scoped to their own company.
 */
describe("GET /api/companies — the picker list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.companies.mockResolvedValue([{ id: "c1", name: "القطاعي" }]);
  });

  it("serves a company-scoped employee their own company instead of 403", async () => {
    mocks.pageAccess.mockResolvedValue(null);
    mocks.auth.mockResolvedValue({ id: "u1", role: "SALES", companyId: "c1", companyAccessIds: [] });

    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual([{ id: "c1", name: "القطاعي" }]);
    expect(mocks.companies.mock.calls[0][0].where).toMatchObject({ id: { in: ["c1"] } });
  });

  it("still refuses the financial list to a user without the companies page", async () => {
    mocks.pageAccess.mockResolvedValue(null);
    mocks.auth.mockResolvedValue({ id: "u1", role: "SALES", companyId: "c1" });

    const res = await call("withFinance=1");
    expect(res.status).toBe(403);
    expect(mocks.companies).not.toHaveBeenCalled();
  });

  it("answers 401 when nobody is signed in", async () => {
    mocks.pageAccess.mockResolvedValue(null);
    mocks.auth.mockResolvedValue(null);

    const res = await call();
    expect(res.status).toBe(401);
  });

  it("keeps the group-level user unscoped", async () => {
    mocks.pageAccess.mockResolvedValue({ id: "u2", role: "GENERAL_MANAGER" });

    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.companies.mock.calls[0][0].where).not.toHaveProperty("id");
  });
});
