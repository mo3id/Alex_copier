import { describe, expect, it } from "vitest";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

/**
 * ت16: the protected-role banner used to read «(٣٣/٣٣ صفحة و١٢٣/١٢٣ إجراءً)»
 * while the same screen showed 34 pages and 125 actions — two different numbers
 * on one screen, and the stale pair was in Arabic-Indic digits as well. The
 * banner now states the rule without a count, so it cannot go stale again.
 */
const DIGITS = /[0-9\u0660-\u0669\u06F0-\u06F9]/;

function findKey(bundle: unknown, key: string): string | null {
  const data = bundle as Record<string, unknown>;
  for (const section of Object.values(data)) {
    if (section && typeof section === "object" && key in (section as Record<string, unknown>)) {
      const value = (section as Record<string, unknown>)[key];
      if (typeof value === "string") return value;
    }
  }
  return null;
}

describe("protected role banner", () => {
  it("states the rule in Arabic without any count", () => {
    const message = findKey(ar, "thisRoleIsProtectedWith");
    expect(message).toBeTruthy();
    expect(message).not.toMatch(DIGITS);
    expect(message).toContain("محمي");
  });

  it("states the rule in English without any count", () => {
    const message = findKey(en, "thisRoleIsProtectedWith");
    expect(message).toBeTruthy();
    expect(message).not.toMatch(DIGITS);
  });
});
