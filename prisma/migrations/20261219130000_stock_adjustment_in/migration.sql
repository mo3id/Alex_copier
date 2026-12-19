-- A manual stock increase, with a reason, for corrections the other incoming
-- movements cannot explain.
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'ADJUSTMENT_IN';
