import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizePaymentMethod } from "@/lib/payment-method";

/**
 * Installment selling and `/api/sales/[id]/installments` were intentionally
 * retired (sales are CASH or CREDIT only). This test verifies the route stays
 * removed and `sanitizePaymentMethod` rejects `INSTALLMENT`.
 */
describe("retired sales installments route guard", () => {
  it("does not expose /api/sales/[id]/installments/route.ts", () => {
    const routePath = path.join(
      process.cwd(),
      "src",
      "app",
      "api",
      "sales",
      "[id]",
      "installments",
      "route.ts",
    );
    expect(fs.existsSync(routePath)).toBe(false);
  });

  it("rejects retired INSTALLMENT paymentMethod and accepts CASH / CREDIT only", () => {
    expect(sanitizePaymentMethod("INSTALLMENT")).toBeNull();
    expect(sanitizePaymentMethod("CASH")).toBe("CASH");
    expect(sanitizePaymentMethod("CREDIT")).toBe("CREDIT");
  });
});
