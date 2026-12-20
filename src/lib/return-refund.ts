/**
 * How much of a return goes back as cash, and how much clears the balance.
 *
 * Returning goods on an invoice that was never paid must not hand cash back:
 * the payable goes down and that is all. Returning goods on a paid invoice
 * gives the money back and leaves the balance alone. A partly paid invoice
 * splits: cash up to what was actually paid, the rest against the balance.
 *
 * Returns already approved on the same invoice have taken part of that cash
 * back, so they are counted first — otherwise two returns on one paid invoice
 * could refund the same money twice.
 */
export interface ReturnRefundInput {
  /** The value of this return. */
  total: number;
  /** What the company actually paid on the invoice. */
  cashPaid: number;
  /** Value of earlier approved returns on the same invoice. */
  earlierReturnsTotal?: number;
}

export interface ReturnRefundSplit {
  /** Money that goes back out of (or into) the treasury. */
  refundCash: number;
  /** Amount that clears the customer/supplier balance instead. */
  refundToDebt: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function splitReturnRefund({ total, cashPaid, earlierReturnsTotal = 0 }: ReturnRefundInput): ReturnRefundSplit {
  const value = Math.max(0, Number(total) || 0);
  const paid = Math.max(0, Number(cashPaid) || 0);
  const earlier = Math.max(0, Number(earlierReturnsTotal) || 0);
  const cashLeft = Math.max(0, paid - earlier);
  const refundCash = round2(Math.min(value, cashLeft));
  return { refundCash, refundToDebt: round2(value - refundCash) };
}
