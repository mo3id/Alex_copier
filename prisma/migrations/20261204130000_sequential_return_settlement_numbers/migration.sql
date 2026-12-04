CREATE TABLE "DocumentSequence" (
    "documentType" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("documentType", "year")
);

ALTER TABLE "ReturnTransaction" ADD COLUMN "returnNumber" TEXT;
ALTER TABLE "Settlement" ADD COLUMN "returnTransactionId" TEXT;

CREATE UNIQUE INDEX "ReturnTransaction_returnNumber_key" ON "ReturnTransaction"("returnNumber");
CREATE UNIQUE INDEX "Settlement_returnTransactionId_key" ON "Settlement"("returnTransactionId");

ALTER TABLE "Settlement"
ADD CONSTRAINT "Settlement_returnTransactionId_fkey"
FOREIGN KEY ("returnTransactionId") REFERENCES "ReturnTransaction"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
