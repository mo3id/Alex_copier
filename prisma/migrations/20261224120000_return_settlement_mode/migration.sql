-- The first attempt named the column `settlement`, which is already the name of
-- the Settlement relation on this model. Move it to `settlementMode`.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'ReturnTransaction' AND column_name = 'settlement'
  ) THEN
    ALTER TABLE "ReturnTransaction" RENAME COLUMN "settlement" TO "settlementMode";
  ELSE
    ALTER TABLE "ReturnTransaction" ADD COLUMN IF NOT EXISTS "settlementMode" TEXT;
  END IF;
END $$;
