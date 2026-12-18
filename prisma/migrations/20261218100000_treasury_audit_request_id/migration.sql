-- An edit that is retried must not be applied twice. The audit row carries the
-- client's request id, and the unique pair is what recognises the repeat.
ALTER TABLE "TreasuryTransactionAudit" ADD COLUMN IF NOT EXISTS "clientRequestId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransactionAudit_transactionId_clientRequestId_key"
  ON "TreasuryTransactionAudit"("transactionId", "clientRequestId");
