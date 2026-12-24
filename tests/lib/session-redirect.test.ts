import { describe, it, expect } from "vitest";
import { decideUnauthorized, isSafeNext, signInUrl } from "@/lib/session-redirect";

/**
 * The 401 path, walked as a state machine.
 *
 * The production incident was a loop: the shell sent the reader to /login, the
 * middleware sent him back to /, the shell sent him to /login again. These tests
 * pin the property that makes that impossible rather than the shape of one fix.
 */
describe("401 handling cannot loop", () => {
  it("sends a protected page to sign-in once, carrying the page", () => {
    const action = decideUnauthorized({ currentPath: "/sales?period=all", lastRedirectAt: null, now: 1000 });
    expect(action.kind).toBe("redirect");
    if (action.kind !== "redirect") return;
    expect(action.to).toBe("/login?expired=1&next=%2Fsales%3Fperiod%3Dall");
  });

  it("does nothing at all on the sign-in screen — the edge that closed the loop", () => {
    for (const path of ["/login", "/login?expired=1", "/login?expired=1&next=%2Fsales"]) {
      expect(decideUnauthorized({ currentPath: path, lastRedirectAt: null, now: 1000 })).toEqual({ kind: "stay" });
      // Even straight after a redirect.
      expect(decideUnauthorized({ currentPath: path, lastRedirectAt: 900, now: 1000 })).toEqual({ kind: "stay" });
    }
  });

  it("never redirects twice inside the cooldown", () => {
    const first = decideUnauthorized({ currentPath: "/treasury", lastRedirectAt: null, now: 1000 });
    expect(first.kind).toBe("redirect");
    const second = decideUnauthorized({ currentPath: "/treasury", lastRedirectAt: 1000, now: 1001 });
    expect(second).toEqual({ kind: "stay" });
    const later = decideUnauthorized({ currentPath: "/treasury", lastRedirectAt: 1000, now: 1000 + 10_001 });
    expect(later.kind).toBe("redirect");
  });

  it("is one hop: the destination is the sign-in screen, never another protected page", () => {
    for (const path of ["/", "/sales", "/treasury/statement", "/customers/abc?tab=debts"]) {
      const action = decideUnauthorized({ currentPath: path, lastRedirectAt: null, now: 0 });
      if (action.kind !== "redirect") throw new Error("expected a redirect");
      expect(action.to.startsWith("/login?expired=1")).toBe(true);
      // Walking the destination again stops, so no chain can be built.
      const next = decideUnauthorized({
        currentPath: action.to,
        lastRedirectAt: 0,
        now: 0,
      });
      expect(next).toEqual({ kind: "stay" });
    }
  });

  it("refuses an off-site or protocol-relative next", () => {
    expect(isSafeNext("/sales")).toBe(true);
    expect(isSafeNext("//evil.example")).toBe(false);
    expect(isSafeNext("/\\evil.example")).toBe(false);
    expect(isSafeNext("https://evil.example")).toBe(false);
    expect(signInUrl("//evil.example")).toBe("/login?expired=1&next=%2F");
  });

  it("drops the next parameter when the reader was already signing in", () => {
    expect(signInUrl("/login?expired=1")).toBe("/login?expired=1");
  });
});
