import { describe, expect, it } from "vitest";
import { assertOrOverride, RuleWarningError, withOverrideNote } from "@/lib/services/hr/rule-warning";

describe("rule warnings", () => {
  it("throws when warnings exist and not forced", () => {
    expect(() => assertOrOverride(["a"], false)).toThrow(RuleWarningError);
  });
  it("passes when forced or no warnings", () => {
    expect(() => assertOrOverride(["a"], true)).not.toThrow();
    expect(() => assertOrOverride([], false)).not.toThrow();
  });
  it("adds an audit note only when overridden", () => {
    expect(withOverrideNote("سبب", [])).toBe("سبب");
    expect(withOverrideNote("سبب", ["x"])).toContain("تم تجاوز تحذير: x");
    expect(withOverrideNote("", ["x"])).toBe("[تم تجاوز تحذير: x]");
  });
});
