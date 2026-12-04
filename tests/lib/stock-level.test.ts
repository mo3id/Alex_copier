import { describe, expect, it } from "vitest";
import { DEFAULT_MIN_STOCK, effectiveMinStock, stockLevel } from "@/lib/stock-level";

describe("stockLevel", () => {
  it("uses the default minimum of 5 when the item has none", () => {
    expect(DEFAULT_MIN_STOCK).toBe(5);
    expect(stockLevel(5)).toBe("low");
    expect(stockLevel(6)).toBe("ok");
  });
  it("separates negative, zero and low", () => {
    expect(stockLevel(-1)).toBe("negative");
    expect(stockLevel(0)).toBe("out");
    expect(stockLevel(1)).toBe("low");
  });
  it("respects a per-item minimum", () => {
    expect(stockLevel(8, 10)).toBe("low");
    expect(stockLevel(3, 2)).toBe("ok");
    expect(effectiveMinStock(-4)).toBe(5);
  });
});
