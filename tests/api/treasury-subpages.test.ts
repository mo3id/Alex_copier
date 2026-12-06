import { describe, expect, it } from "vitest";
import { requiredPageForPath } from "@/lib/route-access";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

describe("Treasury receipt and payment subpages", () => {
  it("guards /treasury/receipt and /treasury/payment under the treasury page permission", () => {
    expect(requiredPageForPath("/treasury/receipt")).toBe("treasury");
    expect(requiredPageForPath("/treasury/payment")).toBe("treasury");
  });

  it("provides Arabic and English navigation labels for both subpages", () => {
    expect(ar.navigation.treasuryReceipt).toBe("استلام نقدية");
    expect(ar.navigation.treasuryPayment).toBe("صرف نقدية");
    expect(en.navigation.treasuryReceipt).toBe("Cash Receipt");
    expect(en.navigation.treasuryPayment).toBe("Cash Payment");
  });
});
