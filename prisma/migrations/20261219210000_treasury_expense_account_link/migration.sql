-- Link every cash box and every expense category to the ledger account it posts to.
ALTER TABLE "Treasury" ADD COLUMN "accountId" TEXT;
ALTER TABLE "ExpenseCategory" ADD COLUMN "accountId" TEXT;

ALTER TABLE "Treasury"
  ADD CONSTRAINT "Treasury_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ExpenseCategory"
  ADD CONSTRAINT "ExpenseCategory_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Safe defaults, so nothing blocks while the accountant fills the mapping in:
-- a cash box points at the company's cash account (1001), a box that names a
-- bank points at the bank account (1002) when the chart has one. Every expense
-- category points at the company's general administrative expense account
-- (5002) until it is mapped properly.
UPDATE "Treasury" t
SET "accountId" = a.id
FROM "Account" a
WHERE t."companyId" = a."companyId" AND a.code = '1001'
  AND t."accountId" IS NULL
  AND (t."name" ILIKE '%بنك%' OR t."name" ILIKE '%bank%') = false;

UPDATE "Treasury" t
SET "accountId" = a.id
FROM "Account" a
WHERE t."companyId" = a."companyId" AND a.code = '1002'
  AND t."accountId" IS NULL
  AND (t."name" ILIKE '%بنك%' OR t."name" ILIKE '%bank%');

UPDATE "ExpenseCategory" c
SET "accountId" = a.id
FROM "Account" a
WHERE c."companyId" = a."companyId" AND a.code = '5002'
  AND c."accountId" IS NULL;
