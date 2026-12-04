ALTER TABLE "Contract" ADD COLUMN "companyId" TEXT;
CREATE INDEX "Contract_companyId_idx" ON "Contract"("companyId");
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
