import { describe, it, expect, vi, beforeEach } from "vitest";

const replace = vi.fn();

describe("boot guard", () => {
  beforeEach(() => {
    replace.mockReset();
    // The shell only ever navigates through window.location.replace.
    vi.stubGlobal("window", {
      location: { pathname: "/sales", search: "?period=all", replace },
    });
  });

  it("sends an expired session to sign-in with the page it was on", async () => {
    const { signInAgain } = await import("@/lib/boot-guard");
    signInAgain();
    expect(replace).toHaveBeenCalledTimes(1);
    const target = String(replace.mock.calls[0][0]);
    expect(target.startsWith("/login?expired=1")).toBe(true);
    // Back to the page he was reading after signing in, not the dashboard.
    expect(target).toContain("next=%2Fsales%3Fperiod%3Dall");
  });

  it("recognises the 401 that starts it", async () => {
    const { isUnauthorized } = await import("@/lib/boot-guard");
    expect(isUnauthorized({ status: 401 })).toBe(true);
    expect(isUnauthorized({ status: 403 })).toBe(false);
  });
});
