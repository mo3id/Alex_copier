-- Archiving retires a company that has traded without deleting its books.
ALTER TABLE "Company" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "Company_archivedAt_idx" ON "Company"("archivedAt");
