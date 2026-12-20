import { describe, it, expect } from "vitest";
import { settlementsForActivityLedger } from "@/lib/report-settlements";

// 10.2: the company report's activity list printed every settlement as a cash
// row, so an unverified (INITIAL) settlement showed 1,000 that never entered a
// treasury, and the list footer disagreed with the flow cards.

describe("settlementsForActivityLedger", () => {
  it("keeps only verified settlements", () => {
    const rows = settlementsForActivityLedger([
      { id: "a", status: "VERIFIED" },
      { id: "b", status: "INITIAL" },
      { id: "c", status: "CANCELLED" },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a"]);
  });

  it("returns an empty list for null or undefined", () => {
    expect(settlementsForActivityLedger(null)).toEqual([]);
    expect(settlementsForActivityLedger(undefined)).toEqual([]);
  });

  it("keeps a verified row's own fields untouched", () => {
    const [row] = settlementsForActivityLedger([{ id: "x", status: "VERIFIED", amount: 1000, direction: "ADDITION" }]);
    expect(row).toEqual({ id: "x", status: "VERIFIED", amount: 1000, direction: "ADDITION" });
  });
});
