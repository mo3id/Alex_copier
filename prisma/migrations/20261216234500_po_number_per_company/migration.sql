-- Purchase order numbers are per company and year, so the number has to be
-- unique inside the company rather than across the whole group. Existing
-- numbers stay exactly as they are: each company's counter is seeded from its
-- own highest number the first time it allocates a new one.
DROP INDEX IF EXISTS "PurchaseOrder_orderNumber_key";
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseOrder_companyId_orderNumber_key"
  ON "PurchaseOrder"("companyId", "orderNumber");
