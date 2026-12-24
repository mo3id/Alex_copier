import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/auth-helpers", () => ({ requireAuth: mocks.requireAuth }));

import { GET } from "@/app/api/version/route";

describe("build freshness", () => {
  beforeEach(() => {
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
  });

  it("answers which build is serving, never cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    // A cached answer would tell a stale tab it is up to date.
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as { build?: string };
    expect((body.build ?? "").length).toBeGreaterThan(0);
  });

  it("refuses an anonymous caller like every other route", async () => {
    mocks.requireAuth.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });
});
