import { describe, it, expect } from "vitest";
import {
  SETTLEMENT_AMOUNT_MISMATCH,
  settlementAmountCheck,
  settlementExpectedAmount,
  settlementMismatchBody,
  parseDifferenceResolution,
} from "@/lib/settlements/amount-check";

describe("the settlement amount the system expects", () => {
  it("is what the customer still owes on a collection", () => {
    expect(settlementExpectedAmount({ direction: "ADDITION", party: "CUSTOMER", customerRemainingDebt: 1250 })).toBe(1250);
  });

  it("is the credit the customer holds when money goes back to them", () => {
    expect(settlementExpectedAmount({ direction: "SUBTRACTION", party: "CUSTOMER", customerRemainingDebt: -300 })).toBe(300);
  });

  it("is nothing due when the customer owes nothing", () => {
    expect(settlementExpectedAmount({ direction: "ADDITION", party: "CUSTOMER", customerRemainingDebt: -80 })).toBe(0);
    expect(settlementExpectedAmount({ direction: "ADDITION", party: "CUSTOMER", customerRemainingDebt: null })).toBe(0);
  });

  it("is the engineer's custody balance on a hand-over", () => {
    expect(settlementExpectedAmount({ direction: "ADDITION", party: "ENGINEER", engineerCustodyBalance: 4200.5 })).toBe(4200.5);
  });

  it("is the balance the other way round when paying the engineer", () => {
    expect(settlementExpectedAmount({ direction: "SUBTRACTION", party: "ENGINEER", engineerCustodyBalance: -150 })).toBe(150);
  });

  it("is absent when the settlement names no party", () => {
    expect(settlementExpectedAmount({ direction: "ADDITION", party: null, customerRemainingDebt: 999 })).toBeNull();
  });
});

describe("comparing the entered amount with the expected one", () => {
  it("passes an exact match", () => {
    const check = settlementAmountCheck({ expected: 1250, actual: 1250 });
    expect(check.needsResolution).toBe(false);
    expect(check.difference).toBe(0);
  });

  it("passes a difference smaller than a piastre", () => {
    expect(settlementAmountCheck({ expected: 100, actual: 100.004 }).needsResolution).toBe(false);
  });

  it("asks for a decision when the customer paid more", () => {
    const check = settlementAmountCheck({ expected: 1000, actual: 1200 });
    expect(check.needsResolution).toBe(true);
    expect(check.difference).toBe(200);
  });

  it("asks for a decision when the customer paid less", () => {
    const check = settlementAmountCheck({ expected: 1000, actual: 900 });
    expect(check.needsResolution).toBe(true);
    expect(check.difference).toBe(-100);
  });

  it("never asks when there is no expected figure", () => {
    const check = settlementAmountCheck({ expected: null, actual: 777 });
    expect(check.needsResolution).toBe(false);
    expect(check.expected).toBeNull();
  });

  it("carries the three numbers and the Arabic message in the refusal", () => {
    const body = settlementMismatchBody(settlementAmountCheck({ expected: 1000, actual: 1200 }));
    expect(body.code).toBe(SETTLEMENT_AMOUNT_MISMATCH);
    expect(body.expected).toBe(1000);
    expect(body.actual).toBe(1200);
    expect(body.difference).toBe(200);
    expect(body.error).toContain("1200");
    expect(body.error).toContain("1000");
    expect(body.error).toContain("200");
  });
});

describe("the difference resolution", () => {
  it("accepts the two known choices only", () => {
    expect(parseDifferenceResolution("CREDIT_BALANCE")).toBe("CREDIT_BALANCE");
    expect(parseDifferenceResolution("CASH_REFUND")).toBe("CASH_REFUND");
    expect(parseDifferenceResolution("SOMETHING_ELSE")).toBeNull();
    expect(parseDifferenceResolution(undefined)).toBeNull();
  });
});
