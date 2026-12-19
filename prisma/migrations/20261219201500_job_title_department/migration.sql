-- The job title dialog asked which department the title belongs to and the
-- answer was dropped: there was no column to hold it.
ALTER TABLE "JobTitle" ADD COLUMN "departmentId" TEXT;

CREATE INDEX "JobTitle_departmentId_idx" ON "JobTitle"("departmentId");

ALTER TABLE "JobTitle"
  ADD CONSTRAINT "JobTitle_departmentId_fkey"
  FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
