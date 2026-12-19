-- A movement on a shared treasury has no owning company; the beneficiary is a
-- reporting dimension that says which company the spend or receipt was for.
ALTER TABLE "TreasuryTransaction" ADD COLUMN "beneficiaryCompanyId" TEXT;
CREATE INDEX "TreasuryTransaction_beneficiaryCompanyId_idx" ON "TreasuryTransaction"("beneficiaryCompanyId");
