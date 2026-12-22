-- «فروق أسعار المشتريات» (5003) for every company that already exists.
-- The account is created by ensureStandardAccounts for new companies; this
-- migration is what puts it on the charts that predate it. Additive only:
-- nothing is renamed, renumbered or re-linked.
INSERT INTO "Account" ("id", "code", "name", "accountType", "companyId", "balance", "isActive", "createdAt", "updatedAt")
SELECT
  'accpv' || replace(c."id", '-', ''),
  '5003',
  'فروق أسعار المشتريات',
  'EXPENSE',
  c."id",
  0,
  true,
  now(),
  now()
FROM "Company" c
WHERE NOT EXISTS (
  SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '5003'
);

INSERT INTO "AccountingRoleMap" ("id", "companyId", "role", "accountId", "createdAt", "updatedAt")
SELECT
  'armpv' || replace(c."id", '-', ''),
  c."id",
  'PURCHASE_VARIANCE',
  a."id",
  now(),
  now()
FROM "Company" c
JOIN "Account" a ON a."companyId" = c."id" AND a."code" = '5003'
WHERE NOT EXISTS (
  SELECT 1 FROM "AccountingRoleMap" m WHERE m."companyId" = c."id" AND m."role" = 'PURCHASE_VARIANCE'
);
