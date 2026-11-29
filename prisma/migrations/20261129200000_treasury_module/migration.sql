-- Safe additive migration for Treasury & Cash Management (الخزينة وحركة النقدية)
-- Idempotent: safe to run on databases already synced via `prisma db push` or fresh databases.

DO $$ BEGIN
  CREATE TYPE "TreasuryType" AS ENUM ('CASH', 'BANK', 'CUSTODY');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "TreasuryTxDirection" AS ENUM ('IN', 'OUT');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "TreasuryVoucherType" AS ENUM ('RECEIPT', 'PAYMENT', 'TRANSFER');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "TreasuryTxStatus" AS ENUM ('PENDING', 'POSTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "TreasuryPartyType" AS ENUM ('CUSTOMER', 'SUPPLIER', 'EXPENSE', 'ENGINEER', 'EMPLOYEE', 'SETTLEMENT', 'WORKSHOP', 'OTHER');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "Treasury" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TreasuryType" NOT NULL DEFAULT 'CASH',
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "openingBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "currentBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "allowNegative" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Treasury_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TreasuryTransaction" (
    "id" TEXT NOT NULL,
    "voucherNumber" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "treasuryId" TEXT NOT NULL,
    "direction" "TreasuryTxDirection" NOT NULL,
    "voucherType" "TreasuryVoucherType" NOT NULL,
    "status" "TreasuryTxStatus" NOT NULL DEFAULT 'POSTED',
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "balanceAfter" DOUBLE PRECISION,
    "transactionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT NOT NULL,
    "partyType" "TreasuryPartyType" NOT NULL DEFAULT 'OTHER',
    "customerId" TEXT,
    "supplierId" TEXT,
    "expenseCategoryId" TEXT,
    "expenseId" TEXT,
    "customerPaymentId" TEXT,
    "supplierPaymentId" TEXT,
    "settlementId" TEXT,
    "workshopBookId" TEXT,
    "transferGroupId" TEXT,
    "reversedTransactionId" TEXT,
    "createdBy" TEXT NOT NULL,
    "postedBy" TEXT,
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TreasuryTransaction_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CustomerPayment" ADD COLUMN IF NOT EXISTS "treasuryId" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN IF NOT EXISTS "treasuryId" TEXT;
ALTER TABLE "Settlement" ADD COLUMN IF NOT EXISTS "treasuryId" TEXT;
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "treasuryId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Treasury_companyId_code_key" ON "Treasury"("companyId", "code");
CREATE INDEX IF NOT EXISTS "Treasury_companyId_isActive_idx" ON "Treasury"("companyId", "isActive");

CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_expenseId_key" ON "TreasuryTransaction"("expenseId");
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_customerPaymentId_key" ON "TreasuryTransaction"("customerPaymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_supplierPaymentId_key" ON "TreasuryTransaction"("supplierPaymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_settlementId_key" ON "TreasuryTransaction"("settlementId");
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_reversedTransactionId_key" ON "TreasuryTransaction"("reversedTransactionId");
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransaction_companyId_voucherNumber_key" ON "TreasuryTransaction"("companyId", "voucherNumber");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_treasuryId_transactionDate_idx" ON "TreasuryTransaction"("treasuryId", "transactionDate");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_companyId_transactionDate_idx" ON "TreasuryTransaction"("companyId", "transactionDate");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_customerId_idx" ON "TreasuryTransaction"("customerId");
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_supplierId_idx" ON "TreasuryTransaction"("supplierId");

DO $$ BEGIN
  ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_treasuryId_fkey" FOREIGN KEY ("treasuryId") REFERENCES "Treasury"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_treasuryId_fkey" FOREIGN KEY ("treasuryId") REFERENCES "Treasury"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_treasuryId_fkey" FOREIGN KEY ("treasuryId") REFERENCES "Treasury"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "Expense" ADD CONSTRAINT "Expense_treasuryId_fkey" FOREIGN KEY ("treasuryId") REFERENCES "Treasury"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "Treasury" ADD CONSTRAINT "Treasury_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_treasuryId_fkey" FOREIGN KEY ("treasuryId") REFERENCES "Treasury"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_expenseCategoryId_fkey" FOREIGN KEY ("expenseCategoryId") REFERENCES "ExpenseCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_customerPaymentId_fkey" FOREIGN KEY ("customerPaymentId") REFERENCES "CustomerPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_supplierPaymentId_fkey" FOREIGN KEY ("supplierPaymentId") REFERENCES "SupplierPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "TreasuryTransaction" ADD CONSTRAINT "TreasuryTransaction_postedBy_fkey" FOREIGN KEY ("postedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

