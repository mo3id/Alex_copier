import { describe, it, expect, vi, beforeEach } from "vitest";

const replace = vi.fn();
const store = new Map<string, string>();

beforeEach(() => {
  replace.mockReset();
  store.clear();
  vi.stubGlobal("window", {
    location: { pathname: "/sales", search: "?period=all", replace },
  });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});

describe("goToSignIn — one hop, never twice in a tab", () => {
  it("navigates once and remembers it", async () => {
    const { goToSignIn } = await import("@/lib/sign-in-redirect");
    expect(goToSignIn()).toBe(true);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0][0])).toBe("/login?expired=1&next=%2Fsales%3Fperiod%3Dall");
    // A second 401 from another request in the same tab must not navigate again.
    expect(goToSignIn()).toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the reader is already on the sign-in screen", async () => {
    vi.stubGlobal("window", { location: { pathname: "/login", search: "?expired=1", replace } });
    const { goToSignIn } = await import("@/lib/sign-in-redirect");
    expect(goToSignIn()).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});
