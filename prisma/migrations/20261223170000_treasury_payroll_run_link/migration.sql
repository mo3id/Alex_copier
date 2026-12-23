-- The payroll payout voucher now says which run it pays, so the cancel guard
-- can ask how much cash actually left the box instead of trusting that a
-- payout entry exists.
ALTER TABLE "TreasuryTransaction" ADD COLUMN "payrollRunId" TEXT;
CREATE INDEX "TreasuryTransaction_payrollRunId_idx" ON "TreasuryTransaction"("payrollRunId");
