-- A voucher on the shared treasury belongs to no company. The column becomes
-- optional; every existing row keeps its company untouched.
ALTER TABLE "TreasuryTransaction" ALTER COLUMN "companyId" DROP NOT NULL;
