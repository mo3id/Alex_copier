/**
 * The settlement amount the system computes, and what to do when the amount the
 * collector enters does not match it.
 *
 * A settlement used to accept any positive amount: the number came from the
 * client and nothing compared it with the figure the system already knows. The
 * figure depends on the party, and only ever on movements the system recorded
 * itself — never on another client-supplied number:
 *
 *   - a customer settlement: what the customer still owes (their remaining
 *     debt). A subtraction is money going back to the customer, so the figure
 *     there is the credit they hold.
 *   - an engineer settlement: the engineer's custody balance from their own
 *     statement. A subtraction is money paid out to them, so the figure is the
 *     balance the other way round.
 *   - no party: there is no figure. An accountant may legitimately record a
 *     settlement with no party, so the check does not apply; the save is written
 *     to the audit log as a settlement without a reconciliation figure so it can
 *     be reviewed.
 *
 * When the two numbers differ, the person choosing decides what happens to the
 * difference: it stays on the account as credit, or it goes back as cash.
 */

export const SETTLEMENT_AMOUNT_MISMATCH = "SETTLEMENT_AMOUNT_MISMATCH";

export const SETTLEMENT_DIFFERENCE_RESOLUTIONS = ["CREDIT_BALANCE", "CASH_REFUND"] as const;
export type SettlementDifferenceResolution = (typeof SETTLEMENT_DIFFERENCE_RESOLUTIONS)[number];

/** Money is compared to the piastre; anything smaller is rounding, not a difference. */
export const SETTLEMENT_DIFFERENCE_TOLERANCE = 0.005;

export type SettlementParty = "CUSTOMER" | "ENGINEER" | null;

export interface SettlementExpectationInput {
  direction: "ADDITION" | "SUBTRACTION";
  party: SettlementParty;
  /** `Customer.remainingDebt` before the save: positive is debt, negative is credit. */
  customerRemainingDebt?: number | null;
  /** The engineer statement's closing balance: positive is money in their hands. */
  engineerCustodyBalance?: number | null;
}

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * The amount the system expects for this settlement, or `null` when there is no
 * party to measure against. Always zero or more: a party that owes nothing has
 * nothing due.
 */
export function settlementExpectedAmount(input: SettlementExpectationInput): number | null {
  const { direction, party } = input;
  if (party === "CUSTOMER") {
    const debt = round2(input.customerRemainingDebt ?? 0);
    return Math.max(0, direction === "ADDITION" ? debt : -debt);
  }
  if (party === "ENGINEER") {
    const custody = round2(input.engineerCustodyBalance ?? 0);
    return Math.max(0, direction === "ADDITION" ? custody : -custody);
  }
  return null;
}

export interface SettlementAmountCheck {
  /** `null` when the settlement names no party. */
  expected: number | null;
  actual: number;
  /** `actual - expected`: positive means more than the system expected. */
  difference: number;
  needsResolution: boolean;
}

export function settlementAmountCheck(input: {
  expected: number | null;
  actual: number;
}): SettlementAmountCheck {
  const actual = round2(input.actual);
  if (input.expected === null) {
    return { expected: null, actual, difference: 0, needsResolution: false };
  }
  const expected = round2(input.expected);
  const difference = round2(actual - expected);
  return {
    expected,
    actual,
    difference,
    needsResolution: Math.abs(difference) > SETTLEMENT_DIFFERENCE_TOLERANCE,
  };
}

export function parseDifferenceResolution(value: unknown): SettlementDifferenceResolution | null {
  return SETTLEMENT_DIFFERENCE_RESOLUTIONS.includes(value as SettlementDifferenceResolution)
    ? (value as SettlementDifferenceResolution)
    : null;
}

/** The 409 body: the three numbers, in Arabic, never a bare refusal. */
export function settlementMismatchBody(check: SettlementAmountCheck) {
  const expected = check.expected ?? 0;
  const directionWord = check.difference > 0 ? "زيادة عن المستحق" : "أقل من المستحق";
  return {
    error:
      `المبلغ اللي كتبته ${check.actual} ج.م، والمستحق اللي النظام حاسبه ${expected} ج.م — ` +
      `الفرق ${Math.abs(check.difference)} ج.م (${directionWord}). اختار: يفضل رصيد دائن على الحساب، ولا يترد نقدي؟`,
    code: SETTLEMENT_AMOUNT_MISMATCH,
    expected,
    actual: check.actual,
    difference: check.difference,
    resolutions: [...SETTLEMENT_DIFFERENCE_RESOLUTIONS],
  };
}
