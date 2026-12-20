-- Cancelling a received purchase order used to delete the PURCHASE_IN movement
-- and write a positive ADJUSTMENT in its place: the receipt vanished from the
-- history and the ledger stopped explaining the balance.
--
-- The receipt now stays and a PURCHASE_RETURN_OUT row cancels it, pointing at
-- the row it cancels so a second cancel cannot subtract twice. The column is
-- nullable, so existing rows need no backfill.
ALTER TABLE "StockMovement" ADD COLUMN "reversesMovementId" TEXT;

CREATE INDEX "StockMovement_reversesMovementId_idx"
  ON "StockMovement" ("reversesMovementId");
