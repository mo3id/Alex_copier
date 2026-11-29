-- Investor: company membership + invested amount + optional ownership % + monthly profit.
-- Additive & reversible. No financial records are created/changed/deleted;
-- `email` column is intentionally KEPT (no data loss), just no longer used by the app.

-- 1) new columns
ALTER TABLE "Investor" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Investor" ADD COLUMN "investedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Investor" ADD COLUMN "monthlyProfit" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- 2) ownership percentage becomes optional
ALTER TABLE "Investor" ALTER COLUMN "ownershipPct" DROP NOT NULL;

-- 3) foreign key to Company (membership)
ALTER TABLE "Investor" ADD CONSTRAINT "Investor_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Investor_companyId_idx" ON "Investor"("companyId");

-- 4) backfill pre-existing investors to شركة القطاعي (company3) when it exists.
--    No data is lost; change per investor afterwards if needed.
UPDATE "Investor" SET "companyId" = 'company3'
WHERE "companyId" IS NULL
  AND EXISTS (SELECT 1 FROM "Company" WHERE "id" = 'company3');
