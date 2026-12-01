-- Extend treasury vouchers with investor, employee, and contract parties.
-- Additive and idempotent so it is safe on databases already synced with db push.

ALTER TYPE "TreasuryPartyType" ADD VALUE IF NOT EXISTS 'INVESTOR';
ALTER TYPE "TreasuryPartyType" ADD VALUE IF NOT EXISTS 'MAINTENANCE_CONTRACT';
ALTER TYPE "TreasuryPartyType" ADD VALUE IF NOT EXISTS 'RENTAL';

DO $$ BEGIN
  CREATE TYPE "TreasuryEmployeePaymentKind" AS ENUM ('SALARY', 'ADVANCE', 'LOAN');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "employeeId" TEXT;
ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "employeePaymentKind" "TreasuryEmployeePaymentKind";
ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "advanceId" TEXT;
ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "loanId" TEXT;
ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "investorId" TEXT;
ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "contractId" TEXT;

CREATE INDEX IF NOT EXISTS "TreasuryTransaction_employeeId_idx" ON "TreasuryTransaction"("employeeId");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_investorId_idx" ON "TreasuryTransaction"("investorId");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_contractId_idx" ON "TreasuryTransaction"("contractId");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_advanceId_idx" ON "TreasuryTransaction"("advanceId");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_loanId_idx" ON "TreasuryTransaction"("loanId");

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "EmployeeAdvance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
