import { describe, it, expect } from "vitest";
import { itemsCountLabel, netAfterTradeIn } from "@/lib/arabic-plural";

describe("trade-in wording and money", () => {
  it("counts items the way Arabic does, not \"1 أصناف\"", () => {
    expect(itemsCountLabel(0)).toBe("0 صنف");
    expect(itemsCountLabel(1)).toBe("صنف واحد");
    expect(itemsCountLabel(2)).toBe("صنفين");
    expect(itemsCountLabel(3)).toBe("3 أصناف");
    expect(itemsCountLabel(10)).toBe("10 أصناف");
    expect(itemsCountLabel(11)).toBe("11 صنفًا");
  });

  it("keeps a trade-in worth more than the sale as money owed to the customer", () => {
    // The card used to print 0 here, so the customer's 500 vanished.
    expect(netAfterTradeIn(0, 500)).toBe(-500);
    expect(netAfterTradeIn(1200, 500)).toBe(700);
    expect(netAfterTradeIn(500, 500)).toBe(0);
  });
});
