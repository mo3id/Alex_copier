import { describe, expect, it } from "vitest";
import { treasuryKpiState, treasuryKpiText } from "@/lib/treasury-kpi";

const money = (value: number) => `${value} ج.م`;

describe("treasury KPI cards", () => {
  // ت13: the treasury screen showed 0 while it did not yet know the balance.
  it("draws no number at all while the figures are still loading", () => {
    expect(treasuryKpiState(true, "")).toBe("loading");
    expect(treasuryKpiText(true, "", 0, money)).toBeNull();
    expect(treasuryKpiText(true, "", 1234, money)).toBeNull();
  });

  it("says it does not know when the load failed, instead of showing zero", () => {
    expect(treasuryKpiState(false, "تعذر تحميل البيانات")).toBe("unknown");
    expect(treasuryKpiText(false, "تعذر تحميل البيانات", 0, money)).toBe("—");
    expect(treasuryKpiText(false, "تعذر تحميل البيانات", 1234, money)).toBe("—");
  });

  it("still shows a real zero as zero", () => {
    expect(treasuryKpiState(false, "")).toBe("value");
    expect(treasuryKpiText(false, "", 0, money)).toBe("0 ج.م");
    expect(treasuryKpiText(false, "", 1234, money)).toBe("1234 ج.م");
  });

  it("keeps the loading skeleton ahead of a stale error from the previous attempt", () => {
    expect(treasuryKpiText(true, "خطأ قديم", 500, money)).toBeNull();
  });
});
