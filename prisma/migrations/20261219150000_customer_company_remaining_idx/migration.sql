-- The customer list counts and sums remaining debt per company on every load.
-- The table is small today (a few thousand rows) so this is not the current
-- bottleneck, but the aggregate is the query that grows with the customer book.
CREATE INDEX IF NOT EXISTS "Customer_companyId_remainingDebt_idx"
  ON "Customer" ("companyId", "remainingDebt");
