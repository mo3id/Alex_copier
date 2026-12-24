/**
 * How an approved sales return gives the customer his money back.
 *
 * A return is a credit note: it always reduces what the customer owes first.
 * The part he already paid above what is still owed is the only money that can
 * actually leave — and the person approving decides how:
 *
 *   «رصيد دائن للعميل» (credit, the default) — nothing leaves the treasury. The
 *   whole return value comes off his balance, and the excess becomes money
 *   under his account that the next invoice spends.
 *
 *   «استرداد نقدي» (cash) — the excess is paid out of the treasury with a
 *   payment voucher, and only the unpaid part comes off his balance.
 *
 * A return on an invoice that was never paid has no excess at all: the whole
 * value reduces the debt and there is nothing to choose.
 */
export type ReturnSettlement = "credit" | "cash";

export interface ReturnSettlementInput {
  /** The value of this return. */
  returnTotal: number;
  /** The invoice it returns against (absent for a return with no invoice). */
  invoiceTotal?: number | null;
  /** What the customer actually handed over on that invoice. */
  paidAmount?: number | null;
  /** How much of that payment was under-account credit, not cash. */
  creditUsed?: number | null;
  /** Value of earlier approved returns on the same invoice. */
  earlierReturnsTotal?: number | null;
  settlement?: ReturnSettlement | null;
}

export interface ReturnSettlementSplit {
  /** Money that leaves the treasury. */
  cash: number;
  /** The part of the return that clears what is still owed. */
  toDebt: number;
  /** How much the customer's balance goes down by (debt plus any credit). */
  toBalance: number;
  /** The part he had already paid above the remaining debt. */
  excess: number;
  /** True when there is money to choose about. */
  hasChoice: boolean;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function returnSettlementSplit(input: ReturnSettlementInput): ReturnSettlementSplit {
  const returnTotal = Math.max(0, round2(Number(input.returnTotal) || 0));
  const invoiceTotal = Math.max(0, Number(input.invoiceTotal) || 0);
  const earlier = Math.max(0, Number(input.earlierReturnsTotal) || 0);
  const cashPaid = Math.max(0, (Number(input.paidAmount) || 0) - (Number(input.creditUsed) || 0));

  // A return with no invoice behind it is a pure credit note: the whole value
  // comes off the party's balance and nothing leaves the treasury.
  if (invoiceTotal <= 0) {
    return { cash: 0, toDebt: returnTotal, toBalance: returnTotal, excess: 0, hasChoice: false };
  }

  // Money already paid back on this invoice cannot be paid twice, so earlier
  // approved returns come off both pools first.
  const cashLeft = Math.max(0, cashPaid - earlier);
  const nonCashPool = Math.max(0, invoiceTotal - cashPaid - earlier);

  const toDebt = round2(Math.min(returnTotal, nonCashPool));
  const excess = round2(returnTotal - toDebt);
  const settlement: ReturnSettlement = input.settlement === "cash" ? "cash" : "credit";

  if (settlement === "cash") {
    const cash = round2(Math.min(excess, cashLeft));
    // Anything the customer paid that cannot come back as cash (already
    // refunded once) stays on his account, so the entry always balances.
    return { cash, toDebt, toBalance: round2(toDebt + (excess - cash)), excess, hasChoice: excess > 0 };
  }
  return { cash: 0, toDebt, toBalance: round2(toDebt + excess), excess, hasChoice: excess > 0 };
}
