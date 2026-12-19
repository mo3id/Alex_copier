-- The department manager was a bare string with no relation, so a department
-- could point at an employee who does not exist. Clearing any stale value first
-- keeps the constraint addable on a database that already holds one.
UPDATE "Department" d
SET "managerId" = NULL
WHERE d."managerId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Employee" e WHERE e."id" = d."managerId");

ALTER TABLE "Department"
  ADD CONSTRAINT "Department_managerId_fkey"
  FOREIGN KEY ("managerId") REFERENCES "Employee"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
