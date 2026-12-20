-- «جاري الشركات الشقيقة» (1400 مدين / 2300 دائن): the balance between sister
-- companies on an internal sale. The seller used to carry it on 1100 «المدينون»,
-- a customer account, and the buyer carried nothing at all, so the two companies
-- never agreed and the customer statement no longer matched 1100.
INSERT INTO "Account" ("id", "companyId", "code", "name", "accountType", "isActive", "createdAt", "updatedAt")
SELECT 'acc-1400-' || c."id", c."id", '1400', 'جاري الشركات الشقيقة — مدين', 'ASSET', true, now(), now()
FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '1400');

INSERT INTO "Account" ("id", "companyId", "code", "name", "accountType", "isActive", "createdAt", "updatedAt")
SELECT 'acc-2300-' || c."id", c."id", '2300', 'جاري الشركات الشقيقة — دائن', 'LIABILITY', true, now(), now()
FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."companyId" = c."id" AND a."code" = '2300');
