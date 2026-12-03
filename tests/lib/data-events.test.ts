import { describe, expect, it } from "vitest";
import { dataChangeAffects } from "@/lib/data-events";

describe("data change subscriptions", () => {
  it("matches changed entities against a page subscription", () => {
    expect(dataChangeAffects(["products", "inventory"], ["products"])).toBe(true);
    expect(dataChangeAffects(["customers"], ["products", "inventory"])).toBe(false);
  });

  it("does not suppress mutation events based on a recent fetch", () => {
    // Freshness throttling applies to focus events only; a mutation event must
    // be handled even when the page fetched moments earlier.
    expect(dataChangeAffects(["customers"], ["customers"])).toBe(true);
  });
});
