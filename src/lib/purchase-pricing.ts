export type PurchaseDiscountType = "AMOUNT" | "PERCENT";

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface PurchaseTotalsInput {
  subtotal: number;
  discountType?: unknown;
  discountValue?: unknown;
  shippingCost?: unknown;
}

export interface PurchaseTotals {
  subtotal: number;
  discountType: PurchaseDiscountType | null;
  discountValue: number;
  /** Money value of the discount, never more than the subtotal. */
  discountAmount: number;
  /** subtotal - discount. This is PurchaseOrder.total and the supplier-balance amount. */
  netTotal: number;
  shippingCost: number;
  /** netTotal + shippingCost: what the invoice really cost the company. */
  totalCost: number;
}

export interface PurchaseForCosting {
  status: string;
  total: number;
  shippingCost?: number | null;
}

/** Inventory cost includes invoice goods plus separately paid shipping, once. */
export function purchaseCostOfGoodsSold(orders: PurchaseForCosting[]): number {
  return round2(
    orders
      .filter((order) => order.status !== "DRAFT" && order.status !== "CANCELLED")
      .reduce((sum, order) => sum + (Number(order.total) || 0) + (Number(order.shippingCost) || 0), 0),
  );
}

export class PurchasePricingError extends Error {
  constructor(message: string, public code: string) {
    super(message);
    this.name = "PurchasePricingError";
  }
}

function num(value: unknown): number {
  if (value === undefined || value === null || value === "") return 0;
  return Number(value);
}

/**
 * Discount is a reduction from the supplier (fixed amount or percentage of the
 * items subtotal). Shipping is paid by the company: it is NOT part of netTotal.
 */
export function computePurchaseTotals(input: PurchaseTotalsInput): PurchaseTotals {
  const subtotal = round2(input.subtotal);
  const rawType = typeof input.discountType === "string" ? input.discountType.trim().toUpperCase() : "";
  const discountValue = num(input.discountValue);
  const shippingCost = num(input.shippingCost);

  if (!Number.isFinite(discountValue) || discountValue < 0) {
    throw new PurchasePricingError("قيمة الخصم غير صالحة", "INVALID_DISCOUNT");
  }
  if (!Number.isFinite(shippingCost) || shippingCost < 0) {
    throw new PurchasePricingError("مصاريف النقل غير صالحة", "INVALID_SHIPPING");
  }

  let discountType: PurchaseDiscountType | null = null;
  let discountAmount = 0;
  if (discountValue > 0) {
    if (rawType !== "AMOUNT" && rawType !== "PERCENT") {
      throw new PurchasePricingError("نوع الخصم غير صالح", "INVALID_DISCOUNT");
    }
    discountType = rawType;
    if (discountType === "PERCENT") {
      if (discountValue > 100) {
        throw new PurchasePricingError("نسبة الخصم لا تزيد عن 100%", "INVALID_DISCOUNT");
      }
      discountAmount = round2((subtotal * discountValue) / 100);
    } else {
      if (round2(discountValue) > subtotal) {
        throw new PurchasePricingError("الخصم أكبر من إجمالي الفاتورة", "DISCOUNT_EXCEEDS_TOTAL");
      }
      discountAmount = round2(discountValue);
    }
  }

  const netTotal = round2(subtotal - discountAmount);
  const ship = round2(shippingCost);
  return {
    subtotal,
    discountType,
    discountValue: discountType ? discountValue : 0,
    discountAmount,
    netTotal,
    shippingCost: ship,
    totalCost: round2(netTotal + ship),
  };
}

/** Non-throwing variant for live form previews: falls back to no discount/shipping plus an error message. */
export function previewPurchaseTotals(input: PurchaseTotalsInput): PurchaseTotals & { error: string } {
  try {
    return { ...computePurchaseTotals(input), error: "" };
  } catch (e) {
    return { ...computePurchaseTotals({ subtotal: input.subtotal }), error: e instanceof Error ? e.message : "قيمة غير صالحة" };
  }
}
