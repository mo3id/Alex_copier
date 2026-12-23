-- A sales invoice carries the id the form sent, so a repeated submit returns
-- the invoice it already created instead of duplicating stock and debt.
ALTER TABLE "SalesOrder" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "SalesOrder_companyId_clientRequestId_key"
  ON "SalesOrder"("companyId", "clientRequestId");
