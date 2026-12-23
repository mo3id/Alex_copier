-- A correction attempt carries an id, so a double click or a retried request
-- returns the entry it already made instead of posting a second one. NULL is
-- allowed and repeats freely: the opening posting itself has no request id.
ALTER TABLE "OpeningBalanceLine" ADD COLUMN "clientRequestId" TEXT;

CREATE UNIQUE INDEX "OpeningBalanceLine_companyId_clientRequestId_key"
  ON "OpeningBalanceLine"("companyId", "clientRequestId");
