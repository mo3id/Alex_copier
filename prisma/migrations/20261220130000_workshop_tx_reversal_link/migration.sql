-- A confirmed workshop-daily movement could not be corrected at all: the row
-- carried no buttons once confirmed. Reversals now stay in the book as their
-- own row pointing at the movement they cancel, so the original keeps its
-- history and a movement cannot be reversed twice. Nullable, so existing rows
-- need no backfill.
ALTER TABLE "WorkshopTransaction" ADD COLUMN "reversesTransactionId" TEXT;

CREATE INDEX "WorkshopTransaction_reversesTransactionId_idx"
  ON "WorkshopTransaction" ("reversesTransactionId");
