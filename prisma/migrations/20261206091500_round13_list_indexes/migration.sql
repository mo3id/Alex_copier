-- The list screens filter and order on the server now, so the columns they use
-- need indexes. Every one of these is additive: no column, row or constraint is
-- touched, and nothing is backfilled.

-- Contracts list: scope by company, filter by status, order by createdAt.
CREATE INDEX "Contract_companyId_status_createdAt_idx" ON "Contract"("companyId", "status", "createdAt");

-- Customers list: searched by name. A customer's company link lives on the
-- per-company ledger, so there is no companyId column here to index.
CREATE INDEX "Customer_name_idx" ON "Customer"("name");

-- Machines list: a machine belongs to a company through its product, and the
-- list orders by createdAt.
CREATE INDEX "Machine_productId_idx" ON "Machine"("productId");
CREATE INDEX "Machine_createdAt_idx" ON "Machine"("createdAt");
