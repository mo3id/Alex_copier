-- The cash-sale customer: one protected card that every cash invoice is booked
-- against. It carries a fixed code so the screens can find it, put it first in
-- every customer picker, and refuse to rename or delete it.
ALTER TABLE "Customer" ADD COLUMN "code" TEXT;
CREATE UNIQUE INDEX "Customer_code_key" ON "Customer"("code");

INSERT INTO "Customer" (
  "id", "code", "name", "customerType", "isActive", "creditLimit",
  "totalDebt", "remainingDebt", "createdAt", "updatedAt"
)
SELECT
  'cash-system-customer', 'CASH-000', 'عميل سيستم نقدي', 'INDIVIDUAL', true, 0,
  0, 0, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "Customer" WHERE "code" = 'CASH-000');
