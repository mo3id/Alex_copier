-- The supplier's balance per company, the mirror of CustomerLedger: 2001 is
-- only readable per supplier through a ledger row, since a supplier card
-- carries no balance of its own.
CREATE TABLE "SupplierLedger" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "balance" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "SupplierLedger_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierLedger_supplierId_companyId_key" ON "SupplierLedger"("supplierId", "companyId");

ALTER TABLE "SupplierLedger" ADD CONSTRAINT "SupplierLedger_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierLedger" ADD CONSTRAINT "SupplierLedger_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
