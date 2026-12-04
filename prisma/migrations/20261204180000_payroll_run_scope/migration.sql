-- Additive: off-cycle payroll runs. Existing runs keep scopeKey = 'MONTHLY'.
ALTER TABLE "PayrollRun" ADD COLUMN "scopeKey" TEXT NOT NULL DEFAULT 'MONTHLY';
DROP INDEX "PayrollRun_companyId_periodId_key";
CREATE UNIQUE INDEX "PayrollRun_companyId_periodId_scopeKey_key" ON "PayrollRun"("companyId", "periodId", "scopeKey");
