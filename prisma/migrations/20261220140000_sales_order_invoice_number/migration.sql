-- A sales invoice needs a number the accountant can quote: every other
-- document already counts (PO-, RET-, STL-, SR-). Rows created before this
-- migration keep a null number and fall back to their id-derived reference.
ALTER TABLE "SalesOrder" ADD COLUMN "invoiceNumber" TEXT;
CREATE UNIQUE INDEX "SalesOrder_invoiceNumber_key" ON "SalesOrder"("invoiceNumber");
