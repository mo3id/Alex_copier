-- Purchase invoice discount (supplier-side, no treasury) and shipping (company-paid, treasury OUT).
-- Additive and idempotent: new columns only, safe to run more than once.
ALTER TABLE "PurchaseOrder"
  ADD COLUMN IF NOT EXISTS "discountType" TEXT,
  ADD COLUMN IF NOT EXISTS "discountValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shippingCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shippingTreasuryId" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentTreasuryId" TEXT;

ALTER TABLE "TreasuryTransaction" ADD COLUMN IF NOT EXISTS "purchaseOrderId" TEXT;
CREATE INDEX IF NOT EXISTS "TreasuryTransaction_purchaseOrderId_idx" ON "TreasuryTransaction"("purchaseOrderId");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TreasuryTransaction_purchaseOrderId_fkey') THEN
    ALTER TABLE "TreasuryTransaction"
      ADD CONSTRAINT "TreasuryTransaction_purchaseOrderId_fkey"
      FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
