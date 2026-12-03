import { describe, expect, it } from "vitest";
import { displayOrderReference } from "@/lib/order-reference";

describe("displayOrderReference", () => {
  it("shows a stable type prefix and readable suffix", () => {
    expect(displayOrderReference("cmx7qg45abcdefgh", "SO")).toBe("SO-ABCDEFGH");
    expect(displayOrderReference("cmx7qg45abcdefgh", "PO")).toBe("PO-ABCDEFGH");
  });
});
