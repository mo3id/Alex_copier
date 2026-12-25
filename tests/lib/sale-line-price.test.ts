import { describe, expect, it } from "vitest";
import { linePriceFor, tierPriceOf } from "@/lib/sale-line-price";

/**
 * سعر السطر لما يتغيّر الصنف.
 *
 * Changing the product used to leave the line at 0 whenever the tier (or the
 * whole product) carried no price: the total read zero, the invoice looked like
 * a real sale, and the reader had to type the price by hand every time.
 */
describe("the price a sale line opens at", () => {
  const product = {
    retailPrice: 250,
    wholesalePrice: 200,
    pricingTiers: { newCustomer: 250, legacyCustomer: 240, sectori: 300 },
  };

  it("takes the price of the chosen tier", () => {
    expect(linePriceFor(product, "legacyCustomer")).toEqual({ price: 240, tier: "legacyCustomer" });
    expect(linePriceFor(product, "sectori")).toEqual({ price: 300, tier: "sectori" });
  });

  it("opens at the product's own price for a tier that was never filled in", () => {
    // jumlaMachines has no figure of its own: the line opens at the product's
    // retail price rather than at zero.
    expect(linePriceFor(product, "jumlaMachines")).toEqual({ price: 250, tier: "jumlaMachines" });
  });

  it("says «no price» instead of writing zero when the product has none", () => {
    expect(linePriceFor({ retailPrice: 0, wholesalePrice: 0, pricingTiers: {} }, "newCustomer")).toEqual({
      price: null,
      tier: "newCustomer",
    });
    expect(linePriceFor(undefined, "newCustomer")).toEqual({ price: null, tier: "newCustomer" });
  });

  it("keeps the engineer price on the wholesale figure", () => {
    expect(tierPriceOf({ retailPrice: 250, wholesalePrice: 200, pricingTiers: {} }, "engineer")).toBe(200);
  });

  it("never writes a zero into the box from the product picker", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const page = fs.readFileSync("src/app/(dashboard)/sales/page.tsx", "utf8");
    expect(page).toContain("merged.unitPrice = resolved.price === null ? \"\" : String(resolved.price);");
    expect(page).not.toContain("merged.unitPrice = String(fallback.price);");
  });
});
