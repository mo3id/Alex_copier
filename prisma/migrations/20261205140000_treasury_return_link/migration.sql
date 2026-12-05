-- Explicit link between a return and the treasury voucher that refunds it.
-- Reversal used to look the voucher up by matching the return number inside the
-- free-text description, which missed returns without a number and could match
-- a longer number with the same prefix.
ALTER TABLE "TreasuryTransaction" ADD COLUMN "returnTransactionId" TEXT;

CREATE INDEX "TreasuryTransaction_returnTransactionId_idx" ON "TreasuryTransaction"("returnTransactionId");

ALTER TABLE "TreasuryTransaction"
ADD CONSTRAINT "TreasuryTransaction_returnTransactionId_fkey"
FOREIGN KEY ("returnTransactionId") REFERENCES "ReturnTransaction"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
