/**
 * How a sale splits between the money that arrived and the goods taken in
 * trade, plus what is still owed.
 *
 * A trade-in pays part of the invoice with stock, so the cash the treasury
 * receives is the invoice minus the trade-in value; booking the whole invoice
 * to cash overstates the box by the trade-in amount and leaves the goods we
 * took in out of inventory.
 */
export function saleJournalSplit(input: {
  total: number;
  tradeInValue?: number | null;
  paymentMethod: string;
  cashUpfront?: number | null;
}): { cashPortion: number; receivablePortion: number; tradeInValue: number } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const total = round2(input.total);
  const tradeInValue = round2(Number(input.tradeInValue) || 0);
  const cashPortion = round2(
    input.paymentMethod === "CASH" ? total - tradeInValue : Number(input.cashUpfront) || 0
  );
  const receivablePortion = round2(total - tradeInValue - cashPortion);
  return { cashPortion, receivablePortion, tradeInValue };
}
