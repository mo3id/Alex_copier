-- Payroll income tax is a per-company choice. A new company starts with it off
-- and turns it on (with its own brackets) when the client wants it.
ALTER TABLE "HrSetting" ALTER COLUMN "taxEnabled" SET DEFAULT false;
