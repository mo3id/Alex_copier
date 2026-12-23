/**
 * ت6: choosing an invoice in the return dialog used to leave one empty row, so
 * the person returning had to add every line by hand and pick the product again
 * from the full catalogue. The rows now arrive from the invoice itself: each
 * returnable item, its real unit value, and an empty quantity.
 *
 * The quantity stays empty on purpose. Only the person returning knows how many
 * pieces come back, and a prefilled quantity would turn one careless save into a
 * full return of the invoice.
 */
export interface ReturnableInvoiceItem {
  id: string;
  productId: string;
  unitPrice: number | null;
  availableQuantity: number;
}

export interface ReturnLineDraft {
  productId: string;
  quantity: string;
  unitPrice: string;
}

export function buildReturnLinesFromInvoice(
  items: ReturnableInvoiceItem[] | null | undefined,
  unitPriceFor: (item: ReturnableInvoiceItem) => number | null | undefined,
): ReturnLineDraft[] {
  const returnable = (items ?? []).filter((item) => Number(item.availableQuantity) > 0);
  if (returnable.length === 0) return [];
  return returnable.map((item) => {
    const computed = unitPriceFor(item);
    const value = computed ?? item.unitPrice ?? 0;
    return {
      productId: item.productId,
      quantity: "",
      unitPrice: String(Number(value) || 0),
    };
  });
}
