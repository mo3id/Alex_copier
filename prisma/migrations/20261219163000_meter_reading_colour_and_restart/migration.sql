-- A machine counter gets its own colour column, an author, and a deliberate
-- "start the counter over" flag, so a lower reading is a decision, not a typo.
ALTER TABLE "MeterReading" ADD COLUMN "colorReading" INTEGER;
ALTER TABLE "MeterReading" ADD COLUMN "enteredById" TEXT;
ALTER TABLE "MeterReading" ADD COLUMN "isRestart" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "MeterReading_machineId_readingDate_idx" ON "MeterReading"("machineId", "readingDate");
