-- Two indexes the list screens read on every page. Both are additive: no
-- column, row or constraint is touched, and nothing is backfilled.
--
-- The customers list scopes by company and orders by createdAt, and the
-- balances screen reads every customer's newest payment for «آخر دفعة».
CREATE INDEX "Customer_companyId_createdAt_idx" ON "Customer"("companyId", "createdAt");
CREATE INDEX "CustomerPayment_customerId_paymentDate_idx" ON "CustomerPayment"("customerId", "paymentDate");
