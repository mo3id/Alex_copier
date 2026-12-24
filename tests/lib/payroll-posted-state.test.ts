import { describe, expect, it } from "vitest";
import { effectivePayrollStatus, isPayrollRunPosted, canLockPayrollRun, canApprovePayrollRun } from "@/lib/payroll-status";

/**
 * A real sheet was posted in fact and stuck in appearance: approving posts the
 * accrual, so the run had a journal entry while its status still said APPROVED.
 * The screen showed «معتمد» with «قفل وترحيل» still on it, and the payout step
 * never opened. The state is read from the entry the run actually has.
 */
describe("a payroll sheet's state comes from its journal entry", () => {
  it("treats a run with an entry as posted even when the column says approved", () => {
    const run = { status: "APPROVED", journalEntryId: "cmy1i885x002707lc850kedrr" };
    expect(effectivePayrollStatus(run)).toBe("LOCKED");
    expect(isPayrollRunPosted(run)).toBe(true);
  });

  it("leaves a genuinely approved run without an entry as approved", () => {
    expect(effectivePayrollStatus({ status: "APPROVED", journalEntryId: null })).toBe("APPROVED");
    expect(isPayrollRunPosted({ status: "APPROVED", journalEntryId: null })).toBe(false);
  });

  it("hides the lock button once the run is posted, so it cannot be pressed twice", () => {
    const posted = { status: "APPROVED", journalEntryId: "je-1" };
    expect(canLockPayrollRun(effectivePayrollStatus(posted))).toBe(false);
    expect(canApprovePayrollRun(effectivePayrollStatus(posted))).toBe(false);
  });

  it("keeps the normal steps open for a draft run", () => {
    expect(effectivePayrollStatus({ status: "DRAFT", journalEntryId: null })).toBe("DRAFT");
    expect(canApprovePayrollRun(effectivePayrollStatus({ status: "DRAFT", journalEntryId: null }))).toBe(true);
  });

  it("reads a locked run as locked", () => {
    expect(effectivePayrollStatus({ status: "LOCKED", journalEntryId: "je-1" })).toBe("LOCKED");
  });
});
