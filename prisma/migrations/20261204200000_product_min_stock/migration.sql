-- Additive: optional per-product minimum stock (low-stock level).
ALTER TABLE "Product" ADD COLUMN "minStock" DOUBLE PRECISION;
