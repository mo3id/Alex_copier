-- The job-title form asks for a code and the record had no column for it, so
-- the code was accepted and dropped. Nullable: existing rows have none.
ALTER TABLE "JobTitle" ADD COLUMN IF NOT EXISTS "code" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "JobTitle_companyId_code_key"
  ON "JobTitle"("companyId", "code");
