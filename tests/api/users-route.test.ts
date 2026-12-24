import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const prisma = {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    role: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    engineer: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    session: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    serviceRequest: { updateMany: vi.fn(), count: vi.fn() },
    visit: { count: vi.fn() },
    settlement: { count: vi.fn(), updateMany: vi.fn() },
    sparePartCustody: { count: vi.fn() },
    engineerSalary: { count: vi.fn() },
    warranty: { count: vi.fn(), updateMany: vi.fn() },
  } as Record<string, any>;
  prisma.$transaction = vi.fn(async (callback: (tx: typeof prisma) => unknown) => callback(prisma));
  return {
    prisma,
    requireAuth: vi.fn(),
    requireRole: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  // The users screen asks for its own matrix key; these tests decide who is
  // allowed through the admin role, so the page answer follows it.
  requirePageAccess: async () => mocks.requireRole(),
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: vi.fn(),
  requireAnyAction: vi.fn(),
  requireRole: mocks.requireRole,
  requireSuperAdmin: mocks.requireRole,
}));
vi.mock("bcryptjs", () => ({
  hash: vi.fn(async (password: string) => `hashed:${password}`),
  compare: vi.fn(),
}));

import { GET, POST } from "@/app/api/users/route";
import { PUT, DELETE } from "@/app/api/users/[id]/route";

const admin = { id: "admin_1", role: "GENERAL_MANAGER" };
const accountant = { id: "acc_1", role: "ACCOUNTANT" };

function postRequest(body: object) {
  return new Request("http://localhost/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function putRequest(id: string, body: object) {
  return new Request(`http://localhost/api/users/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validPayload = {
  name: "محمد أحمد",
  phone: "01012345678",
  password: "secret123",
  role: "SALES_EMPLOYEE",
};

/** Every role except the two group-level ones now needs a company. */
const withCompany = { ...validPayload, companyId: "cmp_1" };

/** Only the company the test names exists. */
function mockCompanies() {
  mocks.prisma.company.findUnique.mockImplementation((args: unknown) => {
    const where = (args as { where?: { id?: string } })?.where;
    return Promise.resolve(where?.id === "cmp_1" ? { id: "cmp_1" } : null);
  });
}

describe("GET /api/users (admin only)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns 403 for authenticated non-admin roles", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(accountant);
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("returns users without password hashes for the admin", async () => {
    mocks.requireRole.mockResolvedValue(admin);
    mocks.prisma.user.findMany.mockResolvedValue([
      { id: "u1", name: "أحمد", email: "a@x.com", role: "ENGINEER", companyId: null, isActive: true, createdAt: "2025-01-01" },
    ]);
    const res = await GET();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data[0].name).toBe("أحمد");
    expect(data[0].passwordHash).toBeUndefined();
  });
});

describe("POST /api/users (create account)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue(admin);
    mocks.prisma.user.findUnique.mockResolvedValue(null);
    mockCompanies();
  });

  it("returns 401 when unauthenticated and 403 for non-admin", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    expect((await POST(postRequest(validPayload))).status).toBe(401);

    mocks.requireAuth.mockResolvedValue(accountant);
    expect((await POST(postRequest(validPayload))).status).toBe(403);
    expect(mocks.prisma.user.create).not.toHaveBeenCalled();
  });

  it("creates a user with a bcrypt-hashed password and sanitized response", async () => {
    mocks.prisma.user.create.mockResolvedValue({
      id: "new_1",
      name: validPayload.name,
      phone: validPayload.phone,
      role: "SALES_EMPLOYEE",
      companyId: null,
      isActive: true,
      createdAt: "2025-08-01",
    });

    const res = await POST(postRequest(withCompany));
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.phone).toBe(validPayload.phone);
    expect(data.passwordHash).toBeUndefined();

    const createArg = mocks.prisma.user.create.mock.calls[0][0];
    expect(createArg.data.passwordHash).toBe("hashed:secret123");
    expect(createArg.data.role).toBe("SALES_EMPLOYEE");
    expect(JSON.stringify(data)).not.toContain("passwordHash");
  });

  it("normalizes phone by removing formatting", async () => {
    mocks.prisma.user.create.mockResolvedValue({ id: "n2" });
    await POST(postRequest({ ...withCompany, phone: "  (010) 1234-5678 " }));
    expect(mocks.prisma.user.create.mock.calls[0][0].data.phone).toBe("01012345678");
  });

  it("rejects missing required fields with Arabic message", async () => {
    for (const key of ["name", "phone", "password"]) {
      const body: Record<string, unknown> = { ...validPayload };
      delete body[key];
      const res = await POST(postRequest(body));
      const data = await res.json();
      expect(res.status).toBe(400);
      expect(data.error).toContain("مطلوبة");
    }
    expect(mocks.prisma.user.create).not.toHaveBeenCalled();
  });

  it("rejects invalid phone format", async () => {
    const res = await POST(postRequest({ ...validPayload, phone: "123" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("التليفون");
  });

  it("rejects passwords shorter than 6 characters", async () => {
    const res = await POST(postRequest({ ...validPayload, password: "abc" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("6 أحرف");
  });

  it("rejects invalid roles", async () => {
    const res = await POST(postRequest({ ...validPayload, role: "SUPER_HACKER" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("الدور غير صالح");
  });

  it("accepts every role defined in permissions", async () => {
    mocks.prisma.user.create.mockResolvedValue({ id: "x" });
    for (const role of [
      "GENERAL_MANAGER",
      "COMPANY_MANAGER",
      "ACCOUNTANT",
      "MAINTENANCE_MANAGER",
      "WORKSHOP_MANAGER",
      "ENGINEER",
      "SALES_EMPLOYEE",
    ]) {
      mocks.prisma.user.create.mockClear();
      // A group-level role is the only kind that may be created without a company.
      const companyScoped = role !== "GENERAL_MANAGER" && role !== "ACCOUNTANT";
      const res = await POST(postRequest({
        ...validPayload,
        phone: `01012345${String(role.length).padStart(3, "0")}`,
        role,
        ...(companyScoped ? { companyId: "cmp_1" } : {}),
      }));
      expect(res.status).toBe(201);
      expect(mocks.prisma.user.create.mock.calls[0][0].data.role).toBe(role);
    }
  });

  it("refuses a company-scoped role without a company", async () => {
    const res = await POST(postRequest(validPayload));
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.code).toBe("COMPANY_REQUIRED_FOR_ROLE");
    expect(data.error).toContain("شركة");
    expect(mocks.prisma.user.create).not.toHaveBeenCalled();

    // The group-level roles are the exception: they work across companies.
    mocks.prisma.user.create.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER" });
    const gm = await POST(postRequest({ ...validPayload, role: "GENERAL_MANAGER" }));
    expect(gm.status).toBe(201);
  });

  it("returns 409 when the phone already exists", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({ id: "existing" });
    const res = await POST(postRequest(withCompany));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("مستخدم بالفعل");
    expect(mocks.prisma.user.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown companyId", async () => {
    const res = await POST(postRequest({ ...validPayload, companyId: "ghost_company" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("الشركة غير موجودة");
  });

  it("links the company when companyId exists", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "cmp_1" });
    mocks.prisma.user.create.mockResolvedValue({ id: "n3" });
    const res = await POST(postRequest({ ...validPayload, companyId: "cmp_1" }));
    expect(res.status).toBe(201);
    expect(mocks.prisma.user.create.mock.calls[0][0].data.companyId).toBe("cmp_1");
  });
});

describe("PUT /api/users/[id] (update account)", () => {
  const targetId = "user_9";

  function callPut(id: string, body: object) {
    return PUT(putRequest(id, body), { params: Promise.resolve({ id }) });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue(admin);
    mocks.prisma.company.findUnique.mockResolvedValue(null);
  });

  it("returns 403 for non-admins", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(accountant);
    const res = await callPut(targetId, { name: "x" });
    expect(res.status).toBe(403);
  });

  it("returns 404 when target does not exist", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue(null);
    const res = await callPut(targetId, { name: "جديد" });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain("غير موجود");
  });

  it("blocks changing your own role or status", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: admin.id,
      name: "Admin", email: "a@x.com", passwordHash: "h", role: "GENERAL_MANAGER", companyId: null, isActive: true,
    });
    const byRole = await callPut(admin.id, { role: "ACCOUNTANT" });
    expect(byRole.status).toBe(400);
    expect((await byRole.json()).error).toContain("حسابك الشخصي");

    const byStatus = await callPut(admin.id, { isActive: false });
    expect(byStatus.status).toBe(400);
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();
  });

  it("updates role without touching the password", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: targetId, name: "علي", email: "ali@x.com", passwordHash: "h", role: "ENGINEER", companyId: "cmp_1", isActive: true,
    });
    mocks.prisma.user.update.mockResolvedValue({ id: targetId, role: "WORKSHOP_MANAGER" });

    const res = await callPut(targetId, { role: "WORKSHOP_MANAGER" });
    expect(res.status).toBe(200);

    const arg = mocks.prisma.user.update.mock.calls[0][0];
    expect(arg.data.role).toBe("WORKSHOP_MANAGER");
    expect(arg.data.passwordHash).toBeUndefined();
  });

  it("hashes and updates a new password; ignores empty password field", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: targetId, name: "علي", email: "ali@x.com", passwordHash: "old", role: "ENGINEER", companyId: null, isActive: true,
    });
    mocks.prisma.user.update.mockResolvedValue({ id: targetId });

    await callPut(targetId, { password: "brandNew77" });
    expect(mocks.prisma.user.update.mock.calls[0][0].data.passwordHash).toBe("hashed:brandNew77");

    mocks.prisma.user.update.mockClear();
    const emptyOnly = await callPut(targetId, { password: "" });
    expect(emptyOnly.status).toBe(400);
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();
  });

  it("rejects short replacement passwords", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: targetId, name: "علي", email: "ali@x.com", passwordHash: "old", role: "ENGINEER", companyId: null, isActive: true,
    });
    const res = await callPut(targetId, { password: "123" });
    expect(res.status).toBe(400);
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();
  });

  it("prevents assigning a phone that belongs to another user", async () => {
    mocks.prisma.user.findUnique
      .mockResolvedValueOnce({ id: targetId, name: "علي", phone: "01011111111", passwordHash: "h", role: "ENGINEER", companyId: null, isActive: true })
      .mockResolvedValueOnce({ id: "someone_else", phone: "01022222222" });
    const res = await callPut(targetId, { phone: "01022222222" });
    expect(res.status).toBe(409);
  });

  it("allows editing your own name/password but never role/status", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: admin.id, name: "Admin", email: "gm@x.com", passwordHash: "h", role: "GENERAL_MANAGER", companyId: null, isActive: true,
    });
    mocks.prisma.user.update.mockResolvedValue({ id: admin.id });

    const ok = await callPut(admin.id, { name: "اسم جديد", password: "newPass99" });
    expect(ok.status).toBe(200);

    const blocked = await callPut(admin.id, { role: "ENGINEER", isActive: false });
    expect(blocked.status).toBe(400);
  });

  it("toggles isActive as a boolean only", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: targetId, name: "علي", email: "ali@x.com", passwordHash: "h", role: "ENGINEER", companyId: null, isActive: true,
    });
    mocks.prisma.user.update.mockResolvedValue({ id: targetId, isActive: false });

    const ok = await callPut(targetId, { isActive: false });
    expect(ok.status).toBe(200);
    expect(mocks.prisma.user.update.mock.calls[0][0].data.isActive).toBe(false);

    const bad = await callPut(targetId, { isActive: "yes" });
    expect(bad.status).toBe(400);
  });

  it("blocks disabling the last active GENERAL_MANAGER and blocks non-GM from editing GM", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: "other_gm", name: "أحمد", email: "gm2@x.com", passwordHash: "h", role: "GENERAL_MANAGER", companyId: "c1", isActive: true,
    });
    mocks.prisma.user.count = vi.fn().mockResolvedValue(0);
    const lastGm = await callPut("other_gm", { isActive: false });
    expect(lastGm.status).toBe(409);
    expect((await lastGm.json()).code).toBe("LAST_GENERAL_MANAGER");
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();

    mocks.requireRole.mockResolvedValueOnce({ id: "cm1", role: "COMPANY_MANAGER", companyId: "c1" });
    const crossRole = await callPut("other_gm", { role: "GENERAL_MANAGER" });
    expect(crossRole.status).toBe(403);
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();
  });

  it("assigns roleId from Role table when editing role by key, and keeps legacy null roleId users editable", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: "u_legacy",
      name: "علاء صبحي",
      email: null,
      passwordHash: "h",
      role: "SALES_EMPLOYEE",
      roleId: null,
      companyId: "cmp_1",
      isActive: true,
    });
    mocks.prisma.role.findUnique.mockResolvedValue({ id: "role_acc_id", key: "ACCOUNTANT" });
    mocks.prisma.user.update.mockResolvedValue({
      id: "u_legacy",
      name: "علاء صبحي",
      role: "ACCOUNTANT",
      roleId: "role_acc_id",
      companyId: "cmp_1",
      isActive: true,
    });

    const roleChangeRes = await callPut("u_legacy", { role: "ACCOUNTANT" });
    expect(roleChangeRes.status).toBe(200);
    expect(mocks.prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: "ACCOUNTANT",
          roleId: "role_acc_id",
        }),
      }),
    );

    mocks.prisma.user.update.mockClear();
    const legacyNameRes = await callPut("u_legacy", { name: "علاء صبحي محدث" });
    expect(legacyNameRes.status).toBe(200);
    expect(mocks.prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "علاء صبحي محدث",
        }),
      }),
    );
  });
});

describe("POST /api/users (roleId resolution)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue(admin);
    mockCompanies();
  });

  it("populates roleId from Role table when creating user with role string", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue(null);
    mocks.prisma.role.findUnique.mockResolvedValue({ id: "role_sales_id" });
    mocks.prisma.user.create.mockResolvedValue({
      id: "u_new",
      name: withCompany.name,
      phone: withCompany.phone,
      role: "SALES_EMPLOYEE",
      roleId: "role_sales_id",
      companyId: "cmp_1",
      isActive: true,
      createdAt: new Date(),
    });

    const res = await POST(postRequest(withCompany));
    expect(res.status).toBe(201);
    expect(mocks.prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: "SALES_EMPLOYEE",
          roleId: "role_sales_id",
        }),
      }),
    );
  });
});

describe("DELETE /api/users/[id] (delete account)", () => {
  function callDelete(id: string) {
    return DELETE(new Request(`http://localhost/api/users/${id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id }),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue(admin);
  });

  it("blocks deleting yourself", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: admin.id, name: "Admin", email: "a@x.com", passwordHash: "h", role: "GENERAL_MANAGER", companyId: null, isActive: true,
    });
    const res = await callDelete(admin.id);
    expect(res.status).toBe(400);
  });

  it("blocks deleting the last active GENERAL_MANAGER", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: "other_gm", name: "أحمد", email: "gm2@x.com", passwordHash: "h", role: "GENERAL_MANAGER", companyId: null, isActive: true,
    });
    mocks.prisma.user.count = vi.fn().mockResolvedValue(0);
    const res = await callDelete("other_gm");
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("LAST_GENERAL_MANAGER");
    expect(mocks.prisma.user.delete).not.toHaveBeenCalled();
  });
});
