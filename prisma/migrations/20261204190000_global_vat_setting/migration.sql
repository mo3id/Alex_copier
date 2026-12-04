-- Additive: global default VAT rate (%) for tax invoices.
ALTER TABLE "SystemSetting" ADD COLUMN "defaultVatRate" DOUBLE PRECISION NOT NULL DEFAULT 14;
