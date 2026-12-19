-- Opening stock as a movement of its own, so a product's card and its movement
-- history start at the same place.
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'OPENING_IN';
