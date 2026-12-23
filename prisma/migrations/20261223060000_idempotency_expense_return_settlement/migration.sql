-- One document per save attempt (ت25): expenses, returns and settlements get the same
-- guard the sales invoice got, so a double submit or a retried request cannot pay the
-- money out twice.

ALTER TABLE "Expense" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "Expense_companyId_clientRequestId_key" ON "Expense"("companyId", "clientRequestId");

ALTER TABLE "ReturnTransaction" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "ReturnTransaction_companyId_clientRequestId_key" ON "ReturnTransaction"("companyId", "clientRequestId");

ALTER TABLE "Settlement" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "Settlement_companyId_clientRequestId_key" ON "Settlement"("companyId", "clientRequestId");
