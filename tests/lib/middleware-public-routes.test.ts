import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ getToken: vi.fn() }));

vi.mock("next-auth/jwt", () => ({ getToken: mocks.getToken }));

import { middleware } from "@/middleware";

function request(path: string, cookies: Record<string, string> = {}) {
  const headers = new Headers();
  const cookie = Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join("; ");
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(new Request(`https://erp.example${path}`, { headers }));
}

describe("middleware — a public route can never be bounced away", () => {
  beforeEach(() => {
    mocks.getToken.mockReset();
  });

  it("stays on /login even when a cookie reads as signed in", async () => {
    // This is the half of the loop that trapped the reader: a token the APIs
    // rejected still sent him from /login back to the dashboard.
    mocks.getToken.mockResolvedValue({ sub: "u1", role: "ACCOUNTANT" });
    const response = await middleware(request("/login", { "authjs.session-token": "stale" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("stays on every other public route too", async () => {
    mocks.getToken.mockResolvedValue({ sub: "u1", role: "ACCOUNTANT" });
    for (const path of ["/auth/error", "/reset", "/forgot"]) {
      const response = await middleware(request(path));
      expect(response.headers.get("location"), path).toBeNull();
    }
  });

  it("clears the session cookie a rejected token left behind", async () => {
    mocks.getToken.mockResolvedValue(null);
    const response = await middleware(request("/login", { "authjs.session-token": "stale" }));
    const cleared = response.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("authjs.session-token");
    // Next serialises a deletion as an empty value; the cookie must not survive.
    expect(cleared).toMatch(/authjs\.session-token=;|authjs\.session-token=""/);
  });

  it("still sends a signed-out reader from a protected page to sign-in", async () => {
    mocks.getToken.mockResolvedValue(null);
    const response = await middleware(request("/sales"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("lets a signed-in reader through", async () => {
    mocks.getToken.mockResolvedValue({ sub: "u1", role: "ACCOUNTANT" });
    const response = await middleware(request("/sales"));
    expect(response.headers.get("location")).toBeNull();
  });
});
