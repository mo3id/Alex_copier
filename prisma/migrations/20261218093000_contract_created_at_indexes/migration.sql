-- The contracts list is ordered by createdAt with a skip/take, and no index
-- served that order, so every page load sorted the company's whole table before
-- taking its 25 rows. Additive: two indexes, no data change.
CREATE INDEX IF NOT EXISTS "Contract_companyId_createdAt_idx"
  ON "Contract"("companyId", "createdAt");

CREATE INDEX IF NOT EXISTS "Contract_createdAt_idx"
  ON "Contract"("createdAt");
