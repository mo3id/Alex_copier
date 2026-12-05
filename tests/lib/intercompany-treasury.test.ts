import { describe, it, expect } from "vitest";
import { icTreasuryPrefix, internalCashAmount } from "@/lib/intercompany-treasury";

describe("intercompany treasury helpers", () => {
  it("uses the [IC] invoice prefix", () => {
    expect(icTreasuryPrefix("IC-1")).toBe("[IC] IC-1");
  });
  it("cash payment settles the full internal total", () => {
    expect(internalCashAmount("CASH", 0, 150)).toBe(150);
  });
  it("credit payment settles only what was paid, capped at the total", () => {
    expect(internalCashAmount("CREDIT", 0, 150)).toBe(0);
    expect(internalCashAmount("CREDIT", 60, 150)).toBe(60);
    expect(internalCashAmount("CREDIT", 999, 150)).toBe(150);
  });
});
