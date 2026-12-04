import { describe, expect, it } from "vitest";
import { zeroOwnershipWarning } from "@/lib/investor-warnings";

describe("0% investor", () => {
  it("returns a ZERO_OWNERSHIP warning", () => {
    expect(zeroOwnershipWarning().code).toBe("ZERO_OWNERSHIP");
  });
});
