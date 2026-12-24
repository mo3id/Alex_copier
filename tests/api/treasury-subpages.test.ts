import { describe, expect, it } from "vitest";
import { requiredPageForPath } from "@/lib/route-access";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

describe("Treasury receipt and payment subpages", () => {
  it("guards each cash voucher with its own permission, not the whole treasury", () => {
    // A role may be allowed to hand out a receipt without being allowed to open
    // the treasury itself (Momen, 24/12 12:59).
    expect(requiredPageForPath("/treasury/receipt")).toBe("cashReceipt");
    expect(requiredPageForPath("/treasury/payment")).toBe("cashPayment");
    expect(requiredPageForPath("/treasury")).toBe("treasury");
  });

  it("provides Arabic and English navigation labels for both subpages", () => {
    expect(ar.navigation.treasuryReceipt).toBe("استلام نقدية");
    expect(ar.navigation.treasuryPayment).toBe("صرف نقدية");
    expect(en.navigation.treasuryReceipt).toBe("Cash Receipt");
    expect(en.navigation.treasuryPayment).toBe("Cash Payment");
  });
});
