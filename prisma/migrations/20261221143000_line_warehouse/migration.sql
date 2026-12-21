-- Which warehouse a sales or purchase line moves its stock in.
--
-- Nullable on purpose: every row written before this migration keeps working
-- and is read as the company's main warehouse, which is exactly where those
-- movements were posted. New rows carry the warehouse the user picked.
ALTER TABLE "SalesOrderItem" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "warehouseId" TEXT;

CREATE INDEX "SalesOrderItem_warehouseId_idx" ON "SalesOrderItem"("warehouseId");
CREATE INDEX "PurchaseOrderItem_warehouseId_idx" ON "PurchaseOrderItem"("warehouseId");

ALTER TABLE "SalesOrderItem"
  ADD CONSTRAINT "SalesOrderItem_warehouseId_fkey"
  FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PurchaseOrderItem"
  ADD CONSTRAINT "PurchaseOrderItem_warehouseId_fkey"
  FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
