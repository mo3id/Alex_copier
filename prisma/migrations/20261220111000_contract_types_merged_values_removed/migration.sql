-- Two contract types carried no meaning of their own:
--   PENDING        → CONTRACT_REQUIRED «مطلوب عقد»
--   MAINTENANCE    → MAINTENANCE_ONLY  «صيانة فقط»
-- Both are moved in the data and then removed from the enum, so nobody can
-- create them again. The block is guarded so a second run is a no-op.
DO $$
DECLARE has_old boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'ContractType' AND e.enumlabel = 'PENDING'
  ) INTO has_old;

  IF has_old THEN
    EXECUTE 'UPDATE "Contract" SET "contractType" = ''CONTRACT_REQUIRED'' WHERE "contractType"::text = ''PENDING''';
    EXECUTE 'UPDATE "Contract" SET "contractType" = ''MAINTENANCE_ONLY'' WHERE "contractType"::text = ''MAINTENANCE''';

    CREATE TYPE "ContractType_new" AS ENUM (
      'ARCHIVE',
      'RENTAL',
      'VISIT',
      'WARRANTY',
      'CONTRACT_REQUIRED',
      'MAINTENANCE_ONLY',
      'MAINTENANCE_AND_PARTS',
      'MAINTENANCE_AND_PRINTING'
    );
    ALTER TABLE "Contract" ALTER COLUMN "contractType" TYPE "ContractType_new"
      USING ("contractType"::text::"ContractType_new");
    DROP TYPE "ContractType";
    ALTER TYPE "ContractType_new" RENAME TO "ContractType";
  END IF;
END $$;
