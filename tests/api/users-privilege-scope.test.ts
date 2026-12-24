import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A company manager could create a user inside another company and promote it
 * to general manager. Both endpoints accepted the request because the guard
 * only asked "is this an admin role", and company manager counts as one.
 */

const mocks = vi.hoisted(() => {
  const db = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    role: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    company: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn(), update: vi.fn() },
    session: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    treasuryTransaction: { count: vi.fn().mockResolvedValue(0) },
    expense: { count: vi.fn().mockResolvedValue(0) },
    settlement: { count: vi.fn().mockResolvedValue(0) },
    employee: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({
      user: { create: vi.fn().mockResolvedValue({ id: "new", name: "x", role: "EMPLOYEE" }), update: vi.fn() },
      engineer: { create: vi.fn(), findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
    })),
  };
  return { requireSuperAdmin: vi.fn(), db };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requireSuperAdmin: mocks.requireSuperAdmin,
  // The users screen has its own matrix key now; the admin role that the test
  // hands the route is what actually decides who gets in.
  requirePageAccess: async () => mocks.requireSuperAdmin(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/permissions", async () => {
  const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
  return actual;
});

import { POST } from "@/app/api/users/route";
import { PUT } from "@/app/api/users/[id]/route";

const companyManager = { id: "cm1", role: "COMPANY_MANAGER", companyId: "company1" };

const create = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const edit = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/users/u9", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "u9" }) },
  );

describe("user create and edit are scoped to the actor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue(companyManager);
    mocks.db.user.findUnique.mockResolvedValue(null);
    mocks.db.role.findMany.mockResolvedValue([{ name: "موظف" }]);
  });

  it("refuses creating a user in another company", async () => {
    const res = await create({
      name: "x",
      phone: "01000000911",
      password: "secret1",
      role: "SALES_EMPLOYEE",
      companyId: "company2",
    });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.code).toBe("COMPANY_SCOPE_FORBIDDEN");
    expect(body.error).toContain("شركة أخرى");
  });

  it("refuses handing out a general manager role", async () => {
    const res = await create({
      name: "x",
      phone: "01000000911",
      password: "secret1",
      role: "GENERAL_MANAGER",
      companyId: "company1",
    });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.code).toBe("ROLE_ASSIGN_FORBIDDEN");
  });

  it("refuses editing a user outside the actor's company", async () => {
    mocks.db.user.findUnique.mockResolvedValue({ id: "u9", role: "SALES_EMPLOYEE", companyId: "company2", isActive: true });

    const res = await edit({ name: "y" });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.code).toBe("COMPANY_SCOPE_FORBIDDEN");
  });

  it("refuses promoting a user in the actor's own company to general manager", async () => {
    mocks.db.user.findUnique.mockResolvedValue({ id: "u9", role: "SALES_EMPLOYEE", companyId: "company1", isActive: true });

    const res = await edit({ role: "GENERAL_MANAGER" });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.code).toBe("ROLE_ASSIGN_FORBIDDEN");
  });
});

/**
 * The owner's rule: the accountant runs the whole book exactly like the general
 * manager, so both may place a user inside any company and hand out the top
 * roles. Every other role stays where the tests above put it.
 */
describe("the accountant has the general manager's reach", () => {
  const accountant = { id: "acc1", role: "ACCOUNTANT", companyId: null };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue(accountant);
    mocks.db.user.findUnique.mockResolvedValue(null);
    mocks.db.company.findUnique.mockResolvedValue({ id: "company1" });
    mocks.db.role.findMany.mockResolvedValue([{ name: "موظف" }]);
  });

  it("creates a user inside a specific company", async () => {
    const res = await create({
      name: "تيست موظف",
      phone: "01000000912",
      password: "secret1",
      role: "EMPLOYEE",
      companyId: "company1",
    });

    expect(res.status).toBe(201);
    const created = mocks.db.$transaction.mock.calls.at(-1)?.[0];
    expect(created).toBeTypeOf("function");
  });

  it("creates a user with the company manager role", async () => {
    const res = await create({
      name: "تيست مدير شركة",
      phone: "01000000913",
      password: "secret1",
      role: "COMPANY_MANAGER",
      companyId: "company1",
    });

    expect(res.status).toBe(201);
  });

  it("edits a user who belongs to another company", async () => {
    mocks.db.user.findUnique.mockResolvedValue({ id: "u9", role: "SALES_EMPLOYEE", companyId: "company2", isActive: true });
    mocks.db.user.update.mockResolvedValue({ id: "u9", name: "y", role: "SALES_EMPLOYEE", companyId: "company2", isActive: true });

    const res = await edit({ name: "y" });

    // The scope guard no longer refuses the accountant; whatever the edit does
    // after it is not this test's subject.
    expect(res.status).not.toBe(403);
    expect((await res.json()).code).not.toBe("COMPANY_SCOPE_FORBIDDEN");
  });

  it("still refuses the sales employee the same create", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ id: "s1", role: "SALES_EMPLOYEE", companyId: "company1" });

    const res = await create({
      name: "x",
      phone: "01000000914",
      password: "secret1",
      role: "EMPLOYEE",
      companyId: "company2",
    });

    // A role outside the admin set never reaches this route at all.
    expect([401, 403]).toContain(res.status);
  });
});

describe("a new password is never stored in the clear", () => {
  let created: Record<string, unknown> | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    created = null;
    mocks.requireSuperAdmin.mockResolvedValue({ id: "acc1", role: "ACCOUNTANT", companyId: null });
    mocks.db.user.findUnique.mockResolvedValue(null);
    mocks.db.company.findUnique.mockResolvedValue({ id: "company1" });
    mocks.db.role.findMany.mockResolvedValue([{ name: "موظف" }]);
    mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        user: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
            created = data;
            return { id: "new", ...data };
          }),
          update: vi.fn(),
        },
        engineer: { create: vi.fn(), findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
      }),
    );
  });

  it("seals the readable copy before it reaches the database", async () => {
    const res = await create({
      name: "تيست مستخدم",
      phone: "01000000915",
      password: "saber2245",
      role: "EMPLOYEE",
      companyId: "company1",
    });

    expect(res.status).toBe(201);
    expect(created).not.toBeNull();
    const stored = String(created!.displayPassword);
    expect(stored).not.toBe("saber2245");
    expect(stored.startsWith("enc:v1:")).toBe(true);
  });
});
