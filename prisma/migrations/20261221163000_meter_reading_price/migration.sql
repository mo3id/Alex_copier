-- The counter reading now carries what the accountant charges for it: the unit
-- price they type, and the amount the reading comes to (copies x price).
ALTER TABLE "MeterReading" ADD COLUMN "unitPrice" DOUBLE PRECISION;
ALTER TABLE "MeterReading" ADD COLUMN "amount" DOUBLE PRECISION;
