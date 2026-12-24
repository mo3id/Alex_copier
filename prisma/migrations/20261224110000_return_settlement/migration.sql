-- How an approved return gave the money back: CREDIT (a balance with the
-- customer/supplier) or CASH (a voucher out of / into the treasury).
ALTER TABLE "ReturnTransaction" ADD COLUMN IF NOT EXISTS "settlement" TEXT;
