/**
 * The price a sale line opens at when the reader picks a product or changes the
 * price tier.
 *
 * Changing the product used to leave the line at 0 whenever the chosen tier (or
 * the whole product) carried no price, so the total read zero and the reader had
 * to type the price by hand every time — and could save a zero invoice without
 * noticing. `null` means "no price is known", and the line is left empty for the
 * reader to fill, which the save guard already refuses.
 */
export interface PricedProduct {
  retailPrice?: number | null;
  wholesalePrice?: number | null;
  pricingTiers?: Record<string, number | undefined | null> | null;
}

export const PRICE_TIER_ORDER = ["newCustomer", "legacyCustomer", "jumlaMachines", "jumlaParts", "sectori", "engineer"] as const;

export function tierPriceOf(product: PricedProduct | undefined | null, tier: string): number {
  const value = product?.pricingTiers?.[tier];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (tier === "engineer") return Number(product?.wholesalePrice ?? product?.retailPrice ?? 0) || 0;
  return Number(product?.retailPrice ?? product?.wholesalePrice ?? 0) || 0;
}

export function firstPricedTierOf(product: PricedProduct | undefined | null): { tier: string; price: number } {
  if (!product) return { tier: "newCustomer", price: 0 };
  for (const tier of PRICE_TIER_ORDER) {
    const price = tierPriceOf(product, tier);
    if (price > 0) return { tier, price };
  }
  return { tier: "newCustomer", price: 0 };
}

/**
 * What to put in the line's price box, and the tier it came from. `price: null`
 * means nothing was found: leave the box alone rather than writing a zero.
 */
export function linePriceFor(
  product: PricedProduct | undefined | null,
  tier: string,
): { price: number | null; tier: string } {
  if (!product) return { price: null, tier };
  const direct = tierPriceOf(product, tier);
  if (direct > 0) return { price: direct, tier };
  const fallback = firstPricedTierOf(product);
  if (fallback.price > 0) return { price: fallback.price, tier: fallback.tier };
  return { price: null, tier };
}
