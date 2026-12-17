-- A soft-deleted voucher must not hold a user hostage. The creator and poster
-- links become optional and are cleared when the user row goes; live vouchers
-- always set them at write time.
ALTER TABLE "TreasuryTransaction" DROP CONSTRAINT IF EXISTS "TreasuryTransaction_createdBy_fkey";
ALTER TABLE "TreasuryTransaction" DROP CONSTRAINT IF EXISTS "TreasuryTransaction_postedBy_fkey";

ALTER TABLE "TreasuryTransaction" ALTER COLUMN "createdBy" DROP NOT NULL;

ALTER TABLE "TreasuryTransaction"
  ADD CONSTRAINT "TreasuryTransaction_createdBy_fkey"
  FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TreasuryTransaction"
  ADD CONSTRAINT "TreasuryTransaction_postedBy_fkey"
  FOREIGN KEY ("postedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
