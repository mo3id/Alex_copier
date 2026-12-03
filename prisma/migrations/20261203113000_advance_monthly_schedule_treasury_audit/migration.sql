-- Monthly employee advance schedules and treasury voucher soft-delete/audit support.
-- Additive and idempotent so it is safe on databases created by earlier migrations.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AdvanceScheduleStatus') THEN
    CREATE TYPE "AdvanceScheduleStatus" AS ENUM ('PENDING', 'DEDUCTED', 'CANCELLED');
  END IF;
END $$;

ALTER TABLE "TreasuryTransaction"
  ADD COLUMN IF NOT EXISTS "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "deleteReason" TEXT,
  ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "editedBy" TEXT;

CREATE TABLE IF NOT EXISTS "TreasuryTransactionAudit" (
  "id"            TEXT        NOT NULL,
  "transactionId" TEXT        NOT NULL,
  "companyId"     TEXT        NOT NULL,
  "action"        TEXT        NOT NULL,
  "actorId"       TEXT        NOT NULL,
  "reason"        TEXT,
  "oldValues"     JSONB,
  "newValues"     JSONB,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryTransactionAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TreasuryTransactionAudit_transactionId_createdAt_idx"
  ON "TreasuryTransactionAudit"("transactionId", "createdAt");
CREATE INDEX IF NOT EXISTS "TreasuryTransactionAudit_companyId_createdAt_idx"
  ON "TreasuryTransactionAudit"("companyId", "createdAt");

CREATE TABLE IF NOT EXISTS "EmployeeAdvanceSchedule" (
  "id"            TEXT                  NOT NULL,
  "advanceId"     TEXT                  NOT NULL,
  "companyId"     TEXT                  NOT NULL,
  "employeeId"    TEXT                  NOT NULL,
  "month"         INTEGER               NOT NULL,
  "year"          INTEGER               NOT NULL,
  "amount"        DOUBLE PRECISION      NOT NULL,
  "status"        "AdvanceScheduleStatus" NOT NULL DEFAULT 'PENDING',
  "payrollItemId" TEXT,
  "createdAt"     TIMESTAMP(3)          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3)          NOT NULL,
  CONSTRAINT "EmployeeAdvanceSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeAdvanceSchedule_advanceId_fkey"
    FOREIGN KEY ("advanceId") REFERENCES "EmployeeAdvance"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeAdvanceSchedule_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeAdvanceSchedule_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeAdvanceSchedule_payrollItemId_fkey"
    FOREIGN KEY ("payrollItemId") REFERENCES "PayrollItem"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "EmployeeAdvanceSchedule_advanceId_status_idx"
  ON "EmployeeAdvanceSchedule"("advanceId", "status");
CREATE INDEX IF NOT EXISTS "EmployeeAdvanceSchedule_companyId_employeeId_year_month_sta_idx"
  ON "EmployeeAdvanceSchedule"("companyId", "employeeId", "year", "month", "status");
CREATE INDEX IF NOT EXISTS "EmployeeAdvanceSchedule_payrollItemId_idx"
  ON "EmployeeAdvanceSchedule"("payrollItemId");
