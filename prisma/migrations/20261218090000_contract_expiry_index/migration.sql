-- The expiring-contracts count filters on status and endDate per company; the
-- only index on the table led with createdAt, so the count scanned.
CREATE INDEX IF NOT EXISTS "Contract_companyId_status_endDate_idx"
  ON "Contract"("companyId", "status", "endDate");
