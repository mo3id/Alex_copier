-- Seven screens used to borrow another page's permission, so the roles matrix
-- could neither grant nor withhold them. Each gets a key of its own, and every
-- existing grant is copied onto it so nobody gains or loses a screen when the
-- code starts asking for the new key.
--
--   /users            settings   -> users              (admin roles only)
--   /settings/roles   ADMIN      -> rolesPermissions   (admin roles only)
--   /error-reports    ADMIN      -> errorReports       (admin roles only)
--   /accounts         companies  -> chartOfAccounts
--   /accounting/*     companies  -> journal
--   /treasury/receipt treasury   -> cashReceipt
--   /treasury/payment treasury   -> cashPayment
--
-- The Page/Action rows are created here rather than left to `rbac:sync`,
-- because the build runs `prisma migrate deploy` BEFORE the new code serves:
-- the keys and their grants must exist before any guard asks for them.

INSERT INTO "Page" (id, key, name, icon, "group", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT
  'pg_' || left(md5(m.new_key || random()::text), 24),
  m.new_key, m.new_name, src.icon, src."group", src."sortOrder", true, NOW(), NOW()
FROM (VALUES
  ('users',            'المستخدمون',         'settings'),
  ('rolesPermissions', 'الأدوار والصلاحيات', 'settings'),
  ('errorReports',     'بلاغات الأخطاء',     'settings'),
  ('chartOfAccounts',  'دليل الحسابات',      'companies'),
  ('journal',          'دفتر اليومية',       'companies'),
  ('cashReceipt',      'استلام نقدية',       'treasury'),
  ('cashPayment',      'صرف نقدية',          'treasury')
) AS m(new_key, new_name, src_key)
JOIN "Page" src ON src.key = m.src_key
WHERE NOT EXISTS (SELECT 1 FROM "Page" p WHERE p.key = m.new_key);

INSERT INTO "Action" (id, "pageId", key, name, "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT
  'ac_' || left(md5(p.key || a.key || random()::text), 24),
  p.id, a.key, a.name, a."sortOrder", a."isActive", NOW(), NOW()
FROM (VALUES
  ('users', 'settings'), ('rolesPermissions', 'settings'), ('errorReports', 'settings'),
  ('chartOfAccounts', 'companies'), ('journal', 'companies'),
  ('cashReceipt', 'treasury'), ('cashPayment', 'treasury')
) AS m(new_key, src_key)
JOIN "Page" p ON p.key = m.new_key
JOIN "Page" src ON src.key = m.src_key
JOIN "Action" a ON a."pageId" = src.id
WHERE NOT EXISTS (SELECT 1 FROM "Action" x WHERE x."pageId" = p.id AND x.key = a.key);

INSERT INTO "RolePage" (id, "roleId", "pageId", "canView")
SELECT
  'rp_' || left(md5(r.id || p.id || random()::text), 24),
  r.id, p.id, true
FROM (VALUES
  ('chartOfAccounts', 'companies'), ('journal', 'companies'),
  ('cashReceipt', 'treasury'), ('cashPayment', 'treasury')
) AS m(new_key, src_key)
JOIN "Page" p ON p.key = m.new_key
JOIN "Page" src ON src.key = m.src_key
JOIN "RolePage" rp ON rp."pageId" = src.id AND rp."canView" = true
JOIN "Role" r ON r.id = rp."roleId"
WHERE NOT EXISTS (SELECT 1 FROM "RolePage" x WHERE x."roleId" = r.id AND x."pageId" = p.id);

INSERT INTO "RolePage" (id, "roleId", "pageId", "canView")
SELECT
  'rp_' || left(md5(r.id || p.id || random()::text), 24),
  r.id, p.id, true
FROM (VALUES ('users'), ('rolesPermissions'), ('errorReports')) AS m(new_key)
JOIN "Page" p ON p.key = m.new_key
JOIN "Role" r ON r.key IN ('GENERAL_MANAGER', 'COMPANY_MANAGER', 'ACCOUNTANT')
WHERE NOT EXISTS (SELECT 1 FROM "RolePage" x WHERE x."roleId" = r.id AND x."pageId" = p.id);

INSERT INTO "RoleActionPermission" (id, "roleId", "actionId", "isAllowed")
SELECT
  'ra_' || left(md5(rap."roleId" || na.id || random()::text), 24),
  rap."roleId", na.id, rap."isAllowed"
FROM (VALUES
  ('chartOfAccounts', 'companies'), ('journal', 'companies'),
  ('cashReceipt', 'treasury'), ('cashPayment', 'treasury')
) AS m(new_key, src_key)
JOIN "Page" p ON p.key = m.new_key
JOIN "Page" src ON src.key = m.src_key
JOIN "Action" sa ON sa."pageId" = src.id
JOIN "Action" na ON na."pageId" = p.id AND na.key = sa.key
JOIN "RoleActionPermission" rap ON rap."actionId" = sa.id
WHERE NOT EXISTS (
  SELECT 1 FROM "RoleActionPermission" x WHERE x."roleId" = rap."roleId" AND x."actionId" = na.id
);

INSERT INTO "RoleActionPermission" (id, "roleId", "actionId", "isAllowed")
SELECT
  'ra_' || left(md5(r.id || a.id || random()::text), 24),
  r.id, a.id, true
FROM (VALUES ('users', 'settings'), ('rolesPermissions', 'settings'), ('errorReports', 'settings')) AS m(new_key, src_key)
JOIN "Page" p ON p.key = m.new_key
JOIN "Action" a ON a."pageId" = p.id
JOIN "Role" r ON r.key IN ('GENERAL_MANAGER', 'COMPANY_MANAGER', 'ACCOUNTANT')
WHERE NOT EXISTS (SELECT 1 FROM "RoleActionPermission" x WHERE x."roleId" = r.id AND x."actionId" = a.id);

-- Momen's decision (24/12 12:59): the treasury is not a maintenance or workshop
-- screen. Both roles lose the treasury and the two cash vouchers completely;
-- they read cash numbers from /reports/cash, which they keep.
DELETE FROM "RoleActionPermission" ra
USING "Role" r, "Action" a, "Page" p
WHERE ra."roleId" = r.id
  AND ra."actionId" = a.id
  AND a."pageId" = p.id
  AND r.key IN ('MAINTENANCE_MANAGER', 'WORKSHOP_MANAGER')
  AND p.key IN ('treasury', 'cashReceipt', 'cashPayment');

DELETE FROM "RolePage" rp
USING "Role" r, "Page" p
WHERE rp."roleId" = r.id
  AND rp."pageId" = p.id
  AND r.key IN ('MAINTENANCE_MANAGER', 'WORKSHOP_MANAGER')
  AND p.key IN ('treasury', 'cashReceipt', 'cashPayment');
