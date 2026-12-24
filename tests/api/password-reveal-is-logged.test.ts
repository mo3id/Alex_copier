import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * A revealed password that nobody can trace is the finding an auditor opens
 * with. The log row is written before the password leaves the server, and a log
 * that cannot be written fails the reveal.
 */
const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  requireSuperAdmin: vi.fn(),
  prisma: {
    user: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireSuperAdmin: mocks.requireSuperAdmin,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/company-scope", () => ({
  companyScopeFilter: () => null,
  isGroupLevelRole: () => true,
}));
vi.mock("@/lib/credentials", () => ({
  openCredential: (value: string) => `opened:${value}`,
}));

import { GET } from "@/app/api/users/[id]/password/route";

const params = { params: Promise.resolve({ id: "user_2" }) };
const request = () => new Request("http://localhost/api/users/user_2/password");

describe("كشف كلمة المرور", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue({ id: "u1", name: "حاتم", role: "ACCOUNTANT", companyId: null });
    mocks.prisma.user.findFirst.mockResolvedValue({ id: "user_2", displayPassword: "sealed" });
    // The route wraps the log write in a transaction; run the callback with the
    // same client so the create lands where the test looks for it.
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ auditLog: mocks.prisma.auditLog }),
    );
  });

  it("بيكشف ويسجل: صف PASSWORD_REVEAL + الباسورد في الرد", async () => {
    mocks.prisma.auditLog.create.mockResolvedValue({ id: "log_1" });
    const res = await GET(request(), params);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.password).toBe("opened:sealed");
    expect(mocks.prisma.auditLog.create).toHaveBeenCalledTimes(1);
    const data = mocks.prisma.auditLog.create.mock.calls[0][0].data;
    expect(data.action).toBe("PASSWORD_REVEAL");
    expect(data.entityId).toBe("user_2");
    expect(data.actorId).toBe("u1");
    // The password itself is never written to the log.
    expect(JSON.stringify(data)).not.toContain("opened:sealed");
  });

  it("لو السجل ما اتكتبش: خطأ ومفيش باسورد", async () => {
    mocks.prisma.auditLog.create.mockRejectedValue(new Error("db down"));
    const res = await GET(request(), params);
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.code).toBe("REVEAL_NOT_LOGGED");
    expect(body.password).toBeUndefined();
  });

  it("لو الداتابيز رفضت الـtransaction كله: نفس الرفض", async () => {
    mocks.prisma.$transaction.mockRejectedValue(new Error("connection lost"));
    const res = await GET(request(), params);
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.password).toBeUndefined();
  });

  it("دور مش من أدوار الإدارة: مفيش كشف ومفيش سجل", async () => {
    mocks.requireSuperAdmin.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue({ id: "u9", role: "ENGINEER" });
    const res = await GET(request(), params);
    expect(res.status).toBe(403);
    expect(mocks.prisma.auditLog.create).not.toHaveBeenCalled();
    expect(mocks.prisma.user.findFirst).not.toHaveBeenCalled();
  });
});
