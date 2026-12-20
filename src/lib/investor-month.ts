/**
 * One investor's month: the fixed monthly amount repeats every month, and
 * whatever is not paid in a month is not reset — it carries into the next one.
 * So the month shows the amount due for it, what came in from earlier months,
 * the total owed, what was paid inside the month, and what is left.
 */
export interface InvestorMonthPosition {
  entitlement: number;
  carriedOver: number;
  totalDue: number;
  paid: number;
  remaining: number;
  remainingAfter: number;
  exceeds: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function investorMonthPosition(
  entitlement: number,
  carriedOver: number,
  paidThisMonth: number,
  paymentAmount: number,
): InvestorMonthPosition {
  const due = round2(Math.max(0, Number(entitlement) || 0));
  const carried = round2(Number(carriedOver) || 0);
  const paid = round2(Math.max(0, Number(paidThisMonth) || 0));
  const amount = round2(Math.max(0, Number(paymentAmount) || 0));
  const totalDue = round2(carried + due);
  const remaining = round2(totalDue - paid);
  const remainingAfter = round2(remaining - amount);
  return {
    entitlement: due,
    carriedOver: carried,
    totalDue,
    paid,
    remaining,
    remainingAfter,
    exceeds: remainingAfter < -0.005,
  };
}
