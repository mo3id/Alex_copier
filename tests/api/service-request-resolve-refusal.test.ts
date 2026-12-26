import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * D55 — «تم الحل» on a request that was never assigned to an engineer did
 * nothing: the server refused with RESOLVE_REQUIRES_ENGINEER, the dialog stayed
 * open on «جديد», and the refusal was only a toast. The dialog now shows the
 * refusal where the operator is looking, and offers the engineer picker the
 * server is asking for.
 */

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  prisma: {
    serviceRequest: { findUnique: vi.fn(), update: vi.fn() },
    engineer: { findUnique: vi.fn() },
    approvalLog: { create: vi.fn() },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.requireAction, requireAuth: mocks.requireAuth }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  authFailure: (authed: unknown) =>
    Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));
vi.mock("@/lib/company-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/company-scope")>();
  return { ...actual, canViewCompanyReport: () => true };
});

import { PUT } from "@/app/api/service-requests/[id]/route";

const request = (body: Record<string, unknown>) =>
  new Request("http://localhost/api/service-requests/sr1", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("resolving a service request", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.prisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr1",
      companyId: "c1",
      status: "NEW",
      engineerId: null,
      resolutionNote: null,
    });
    mocks.prisma.serviceRequest.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "sr1", ...data }));
  });

  it("refuses to resolve a request nobody owns, and says why", async () => {
    const res = await PUT(request({ status: "RESOLVED", resolutionNote: "غيرت الفيوزر" }), {
      params: Promise.resolve({ id: "sr1" }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "RESOLVE_REQUIRES_ENGINEER" });
    expect(mocks.prisma.serviceRequest.update).not.toHaveBeenCalled();
  });

  it("resolves once the engineer is named with the note", async () => {
    mocks.prisma.engineer.findUnique.mockResolvedValue({ id: "eng1" });

    const res = await PUT(request({ status: "RESOLVED", resolutionNote: "غيرت الفيوزر", engineerId: "eng1" }), {
      params: Promise.resolve({ id: "sr1" }),
    });

    expect(res.status).toBe(200);
    const data = mocks.prisma.serviceRequest.update.mock.calls[0][0].data;
    expect(data.status).toBe("RESOLVED");
    expect(data.resolutionNote).toBe("غيرت الفيوزر");
    expect(data.engineerId).toBe("eng1");
  });
});

describe("the resolve dialog shows the refusal", () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/service-requests/page.tsx"),
    "utf8",
  );

  it("keeps the server's refusal inside the dialog", () => {
    expect(source).toContain("setResolveError(message)");
    expect(source).toContain('role="alert"');
    expect(source).toContain("{resolveError &&");
  });

  it("sends the engineer chosen in the dialog", () => {
    expect(source).toContain("resolveEngineerId || undefined");
    expect(source).toContain("engineerId ? { engineerId } : {}");
  });
});
