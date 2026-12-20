import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";

/**
 * The users screen keeps a readable copy of each password so an admin can tell
 * someone what theirs is. That copy used to sit in the database as plain text:
 * a dump, or any admin account, handed over every password in the system. It is
 * now sealed with AES-256-GCM under a key derived from the auth secret that is
 * already in the environment.
 */

const mocks = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(),
  requireAuth: vi.fn(),
  db: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    role: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    company: { findUnique: vi.fn() },
    engineer: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireSuperAdmin: mocks.requireSuperAdmin,
  requireAction: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/company-scope", () => ({
  companyScopeFilter: vi.fn(() => null),
  isGroupLevelRole: vi.fn(() => true),
}));

import { isSealedCredential, openCredential, sealCredential } from "@/lib/credentials";
import { GET as revealPassword } from "@/app/api/users/[id]/password/route";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret-for-credential-sealing";
});

describe("sealing a readable password", () => {
  it("does not leave the password in the stored value", () => {
    const sealed = sealCredential("saber2245");

    expect(sealed).toBeTruthy();
    expect(isSealedCredential(sealed)).toBe(true);
    expect(sealed).not.toContain("saber2245");
  });

  it("opens back to exactly the password that was sealed", () => {
    expect(openCredential(sealCredential("saber2245"))).toBe("saber2245");
    expect(openCredential(sealCredential("كلمة سر عربية ١٢٣"))).toBe("كلمة سر عربية ١٢٣");
  });

  it("uses a fresh nonce, so the same password seals to a different value each time", () => {
    expect(sealCredential("same-password")).not.toBe(sealCredential("same-password"));
  });

  it("leaves a legacy plain value readable and does not double-seal", () => {
    expect(openCredential("plain-from-before")).toBe("plain-from-before");
    const once = sealCredential("x123456");
    expect(sealCredential(once)).toBe(once);
  });

  it("refuses to open a value that was tampered with", () => {
    const sealed = sealCredential("tamper-me")!;
    const parts = sealed.split(".");
    const flipped = `${parts[0]}.${Buffer.from(randomBytes(16)).toString("base64")}.${parts[2]}`;

    expect(() => openCredential(flipped)).toThrow();
  });

  it("keeps empty values empty", () => {
    expect(sealCredential("")).toBe("");
    expect(openCredential(null)).toBe(null);
  });
});

describe("GET /api/users/[id]/password", () => {
  const call = () =>
    revealPassword(new Request("http://localhost/api/users/u1/password"), { params: Promise.resolve({ id: "u1" }) });

  it("returns the password to an authorised admin, decrypted", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ id: "admin", role: "ACCOUNTANT", companyId: null });
    mocks.db.user.findFirst.mockResolvedValue({ id: "u1", displayPassword: sealCredential("saber2245") });

    const res = await call();

    expect(res.status).toBe(200);
    expect((await res.json()).password).toBe("saber2245");
  });

  it("still answers a legacy plain row with the password as it is", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ id: "admin", role: "ACCOUNTANT", companyId: null });
    mocks.db.user.findFirst.mockResolvedValue({ id: "u1", displayPassword: "plain-from-before" });

    expect((await (await call()).json()).password).toBe("plain-from-before");
  });

  it("refuses a role that may not reveal passwords", async () => {
    mocks.requireSuperAdmin.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue({ id: "sales", role: "SALES_EMPLOYEE", companyId: "company1" });

    const res = await call();

    expect(res.status).toBe(403);
    expect(mocks.db.user.findFirst).not.toHaveBeenCalled();
  });
});
