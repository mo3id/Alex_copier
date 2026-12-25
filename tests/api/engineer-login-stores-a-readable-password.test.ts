import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل حساب دخول بيتخزن معاه نسخة مقروءة من كلمة المرور.
 *
 * The users screen shows an eye per account so a manager or an accountant can
 * tell the employee his password. Accounts made on that screen had it; the
 * logins made while creating an engineer did not, so those rows showed a dash
 * and the accountant had no way to hand over a password he could not read.
 */
const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  db: {
    user: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn() },
  },
  tx: {
    user: { create: vi.fn() },
    engineer: { create: vi.fn() },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requirePageAccess: vi.fn(),
  requireAuth: mocks.requireAuth,
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

vi.mock("@/lib/audit", () => ({
  auditTransaction: async (run: (tx: unknown) => Promise<unknown>) => run(mocks.tx),
}));

vi.mock("@/lib/reference-cache", () => ({
  REFERENCE_TAGS: {},
  invalidateReference: vi.fn(),
}));

import { POST } from "@/app/api/engineers/route";
import { openCredential, isSealedCredential } from "@/lib/credentials";

const PASSWORD = "Test-123456";

function request(body: Record<string, unknown>) {
  return new Request("http://localhost/api/engineers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/engineers stores a password the users screen can reveal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "gm-1", role: "GENERAL_MANAGER" });
    mocks.requireAuth.mockResolvedValue({ id: "gm-1", role: "GENERAL_MANAGER" });
    mocks.db.user.findUnique.mockResolvedValue(null);
    mocks.tx.user.create.mockResolvedValue({ id: "user-new" });
    mocks.tx.engineer.create.mockResolvedValue({ id: "eng-new", name: "مهندس تيست" });
  });

  it("seals the readable copy next to the hash when the login is created inline", async () => {
    const res = await POST(
      request({
        name: "مهندس تيست",
        phone: "01000000001",
        accountPhone: "01000000001",
        accountPassword: PASSWORD,
      }),
    );
    expect(res.status).toBeLessThan(400);

    expect(mocks.tx.user.create).toHaveBeenCalledTimes(1);
    const created = mocks.tx.user.create.mock.calls[0][0].data;
    // The hash is not readable, so the readable copy is what the eye returns.
    expect(created.passwordHash).not.toContain(PASSWORD);
    expect(isSealedCredential(created.displayPassword)).toBe(true);
    expect(created.displayPassword).not.toContain(PASSWORD);
    expect(openCredential(created.displayPassword)).toBe(PASSWORD);
  });

  it("every place that creates a login also writes the readable copy", () => {
    const roots = ["src/app", "src/lib", "src/components"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
          for (const match of text.matchAll(/(?:tx|prisma)\.user\.create\(\s*\{/g)) {
            const block = text.slice(match.index, match.index + 600);
            if (!block.includes("displayPassword")) offenders.push(rel);
          }
        }
      }
    };
    for (const root of roots) walk(root);
    expect(offenders).toEqual([]);
  });
});
