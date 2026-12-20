-- A sales invoice needs a number the accountant can quote: every other
-- document already counts (PO-, RET-, STL-, SR-). Rows created before this
-- migration keep a null number and fall back to their id-derived reference.
--
-- Written idempotently: the column may already exist if the schema was pushed
-- by hand, and a migration that fails half-way blocks every later deploy.
ALTER TABLE "SalesOrder" ADD COLUMN IF NOT EXISTS "invoiceNumber" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "SalesOrder_invoiceNumber_key" ON "SalesOrder"("invoiceNumber");
