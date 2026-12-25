import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الفحص لازم يشتغل على الاسم الطويل، مش على الاسم الفاضي.
 *
 * The first version of the limit was inserted inside the `if (!name)` block, so
 * it only ever ran for an empty name — the one case that was already refused.
 * A 197-character customer saved without a word. This test calls the route the
 * way the screen does: a real name, far too long.
 */
const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    customer: { create: mocks.create, findMany: vi.fn().mockResolvedValue([]) },
    company: { findUnique: vi.fn().mockResolvedValue({ id: "c1" }) },
  },
}));

vi.mock("@/lib/audit", () => ({
  auditTransaction: async (run: (tx: unknown) => Promise<unknown>) => run({ customer: { create: mocks.create } }),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));

import { POST } from "@/app/api/customers/route";

describe("a long name is refused by the route, not only by the form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "acc-1", role: "ACCOUNTANT", companyId: null });
    mocks.requireAuth.mockResolvedValue({ id: "acc-1", role: "ACCOUNTANT" });
  });

  it("197 characters is a 400 that names the field", async () => {
    const res = await POST(
      new Request("http://localhost/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "ا".repeat(197),
          phone: "01000000009",
          companyId: "c1",
          customerType: "INDIVIDUAL",
        }),
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("NAME_TOO_LONG");
    expect(body.error).toContain("197");
    expect(body.fieldErrors.name).toContain("120");
    // Nothing was written.
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("a name at the limit still saves", async () => {
    mocks.create.mockResolvedValue({ id: "cust-1", name: "ا".repeat(120) });
    const res = await POST(
      new Request("http://localhost/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "ا".repeat(120),
          phone: "01000000008",
          companyId: "c1",
          customerType: "INDIVIDUAL",
        }),
      }),
    );
    // The length rule does not stand in the way of a name that fits; whatever
    // else the route decides is not this test's business.
    const body = await res.json().catch(() => ({}));
    expect(body.code).not.toBe("NAME_TOO_LONG");
  });
});
