-- Allow shared/group-level treasuries (companyId IS NULL) alongside company-scoped treasuries.
ALTER TABLE "Treasury" ALTER COLUMN "companyId" DROP NOT NULL;
