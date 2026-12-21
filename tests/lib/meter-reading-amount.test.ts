import { describe, expect, it } from "vitest";
import { meterReadingAmount } from "@/lib/meter-reading-amount";

describe("meter reading amount", () => {
  it("bills the distance the counter moved times the price the accountant typed", () => {
    expect(meterReadingAmount({ reading: 6000, previousReading: 5000, unitPrice: 0.3 })).toEqual({
      copies: 1000,
      amount: 300,
    });
    expect(meterReadingAmount({ reading: 5000, previousReading: 5000, unitPrice: 0.2 })).toEqual({
      copies: 0,
      amount: 0,
    });
  });

  it("measures a restarted counter from zero, never from the old one", () => {
    expect(meterReadingAmount({ reading: 120, previousReading: 9000, unitPrice: 0.4, isRestart: true })).toEqual({
      copies: 120,
      amount: 48,
    });
  });

  it("treats a first reading as the starting point, not a bill", () => {
    expect(meterReadingAmount({ reading: 5000, previousReading: null, unitPrice: 0.3 })).toEqual({
      copies: null,
      amount: null,
    });
  });

  it("bills nothing when no price was entered, and never a negative amount", () => {
    expect(meterReadingAmount({ reading: 7000, previousReading: 6000, unitPrice: null }).amount).toBeNull();
    expect(meterReadingAmount({ reading: 5900, previousReading: 6000, unitPrice: 0.3 })).toEqual({
      copies: 0,
      amount: 0,
    });
  });
});
