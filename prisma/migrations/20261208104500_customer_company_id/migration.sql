-- AlterTable
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

-- AddForeignKey
ALTER TABLE "Customer" DROP CONSTRAINT IF EXISTS "Customer_companyId_fkey";
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill Customer.companyId for customers with a single CustomerLedger row
UPDATE "Customer" c
SET "companyId" = sub."companyId"
FROM (
  SELECT "customerId", MIN("companyId") AS "companyId"
  FROM "CustomerLedger"
  GROUP BY "customerId"
  HAVING COUNT(*) = 1
) sub
WHERE c."id" = sub."customerId" AND c."companyId" IS NULL;
