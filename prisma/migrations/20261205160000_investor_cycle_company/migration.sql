-- Company on an investor distribution cycle.
--
-- Nullable on purpose: cycles created before this column existed keep working
-- and stay NULL until someone records their company. No backfill runs here.

ALTER TABLE "InvestorDistributionCycle" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

CREATE INDEX IF NOT EXISTS "InvestorDistributionCycle_companyId_idx"
  ON "InvestorDistributionCycle"("companyId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InvestorDistributionCycle_companyId_fkey'
  ) THEN
    ALTER TABLE "InvestorDistributionCycle"
      ADD CONSTRAINT "InvestorDistributionCycle_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "Company"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
