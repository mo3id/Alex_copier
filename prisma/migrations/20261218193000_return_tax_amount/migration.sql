-- The tax part of a return's total, so a sale return can reverse the sale's VAT
-- exactly instead of guessing a rate later.
ALTER TABLE "ReturnTransaction" ADD COLUMN "taxAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
