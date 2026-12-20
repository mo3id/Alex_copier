-- «جاري المدير العام» (2400): the running account between a company and the
-- shared general-manager treasury. A transfer into or out of that treasury is
-- not a move between two of the company's own boxes, so the company side needs
-- an account of its own: Dr 2400 / Cr cash when it funds the treasury, and the
-- reverse when the treasury funds the company.
INSERT INTO "Account" ("id", "companyId", "code", "name", "accountType", "isActive", "createdAt", "updatedAt")
SELECT 'acc-2400-' || c."id", c."id", '2400', 'جاري المدير العام', 'LIABILITY', true, now(), now()
FROM "Company" c
WHERE NOT EXISTS (
  SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '2400'
);

-- 1900 «حساب معلق» and 2100 «مستحق للمستثمرين» were added by hand to the three
-- live companies; new companies need them too, or the voucher journal refuses
-- with CHART_OF_ACCOUNTS_INCOMPLETE.
INSERT INTO "Account" ("id", "companyId", "code", "name", "accountType", "isActive", "createdAt", "updatedAt")
SELECT 'acc-1900-' || c."id", c."id", '1900', 'حساب معلق', 'LIABILITY', true, now(), now()
FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '1900');

INSERT INTO "Account" ("id", "companyId", "code", "name", "accountType", "isActive", "createdAt", "updatedAt")
SELECT 'acc-2100-' || c."id", c."id", '2100', 'مستحق للمستثمرين', 'LIABILITY', true, now(), now()
FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '2100');
