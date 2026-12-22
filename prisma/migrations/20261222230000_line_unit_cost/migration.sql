-- Additive and nullable: rows written before this column existed keep NULL and
-- are treated as "cost not recorded on the line" by the return logic.
ALTER TABLE "SalesOrderItem" ADD COLUMN "unitCost" DOUBLE PRECISION;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "unitCost" DOUBLE PRECISION;
