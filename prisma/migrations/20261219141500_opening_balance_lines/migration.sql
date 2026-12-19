-- The lines one opening-balances posting wrote, so it can be reversed exactly:
-- a journal entry only holds totals per account, and undoing a customer's share
-- from a total is guesswork.
CREATE TABLE "OpeningBalanceLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "secondRefId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "OpeningBalanceLine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OpeningBalanceLine_companyId_idx" ON "OpeningBalanceLine"("companyId");
CREATE INDEX "OpeningBalanceLine_entryId_idx" ON "OpeningBalanceLine"("entryId");

ALTER TABLE "OpeningBalanceLine" ADD CONSTRAINT "OpeningBalanceLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OpeningBalanceLine" ADD CONSTRAINT "OpeningBalanceLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
