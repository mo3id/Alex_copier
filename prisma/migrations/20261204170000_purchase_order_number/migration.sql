ALTER TABLE "PurchaseOrder" ADD COLUMN "orderNumber" TEXT;
CREATE UNIQUE INDEX "PurchaseOrder_orderNumber_key" ON "PurchaseOrder"("orderNumber");
