import { describe, expect, it } from "vitest";
import { sumActiveContractValue } from "@/lib/contract-metrics";

describe("sumActiveContractValue", () => {
  it("sums stored values only for active contracts", () => {
    expect(sumActiveContractValue([
      { status: "ACTIVE", value: 1200 },
      { status: "ACTIVE", value: 800 },
      { status: "TERMINATED", value: 9000 },
      { status: "ACTIVE", value: 0 },
    ])).toBe(2000);
  });
});
