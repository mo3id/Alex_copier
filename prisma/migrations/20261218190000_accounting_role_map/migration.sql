-- Role → account mapping per company. Data, not code: the same build serves any
-- client's chart of accounts. No history is touched; nothing is backfilled.
CREATE TABLE "AccountingRoleMap" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccountingRoleMap_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccountingRoleMap_companyId_role_key" ON "AccountingRoleMap"("companyId", "role");
CREATE INDEX "AccountingRoleMap_companyId_idx" ON "AccountingRoleMap"("companyId");
