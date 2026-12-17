-- A machine now says which company owns it. Nullable on purpose: rows that
-- predate the column, and rows whose signals disagree, stay null and are listed
-- in the backfill report instead of being guessed.
ALTER TABLE "Machine" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

CREATE INDEX IF NOT EXISTS "Machine_companyId_idx" ON "Machine"("companyId");

ALTER TABLE "Machine" DROP CONSTRAINT IF EXISTS "Machine_companyId_fkey";
ALTER TABLE "Machine"
  ADD CONSTRAINT "Machine_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
