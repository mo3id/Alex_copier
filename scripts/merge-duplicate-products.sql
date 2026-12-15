-- دمج المنتجات المكررة في Alex Copier — بنفس الاسم داخل نفس الشركة
-- merge-duplicate-products.sql
--
-- لماذا سكربت وليس من الواجهة: شاشة حركة المخزون تختار المنتج بالاسم، والصفان
-- المكرران يحملان نفس الاسم حرفيًا، فلا توجد طريقة بشرية آمنة لاختيار الصف
-- الصحيح من القائمة. القاعدة التي اتفقنا عليها هي "المطابقة بالمعرّف"، والقائمة
-- لا تعرض المعرّفات. إضافة إلى أن التطبيق لا يملك نوع حركة "نقل بين منتجين"،
-- فأي تنفيذ من الواجهة يكتب حركة شراء وهمية أو تسوية باسم لا يوصف العملية.
--
-- التشغيل (افتراضيًا لا يغيّر شيئًا):
--   psql "$DATABASE_URL" -v apply=0 -f merge-duplicate-products.sql
-- ثم:
--   psql "$DATABASE_URL" -v apply=1 -f merge-duplicate-products.sql
--
-- الثوابت: إجمالي كمية المخزون قبل = بعد، ولا مرجع يشير لمنتج محذوف،
-- وعدد صفوف المخزون ينقص بعدد الصفوف المحذوفة فقط.

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif

BEGIN;

CREATE TEMP TABLE baseline AS
SELECT coalesce(sum(quantity), 0) AS total_qty, count(*) AS inv_rows FROM "WarehouseInventory";

-- الباقي والزائد، بالمعرّف الحرفي. الباقي هو الصف الذي يحمل التاريخ أو الأقدم.
CREATE TEMP TABLE pairs(keeper_id text, loser_id text, grp text, why text) AS VALUES
  ('cmunvowdg001wtcv0os6jk3qx', 'cmwda21ug000108l5rdpwgzzo', '307', 'الأقدم، وبلا مراجع'),
  ('cmvw4kgwq000008jhw2smm1tl', 'cmvw4k7tl000008i69lkkjp0z', '357', 'عليه سطر شراء'),
  ('cmmww8wtxp6f4d6hzhp2rv',   'cmwm3n1lq001308lckp86bcu8', 'بليد درام ريكو', 'عليه سطر شراء وله كود صنف'),
  ('cmmww8wskwymrwv6ltj68r',   'cmwlxmx0k000308l5ww7jv0k1', 'تيفلون ريكو 301', 'عليه سطرا شراء مقابل سطر'),
  ('cmwao5kc9000p08jm0aqypjwh', 'cmwanezqs000207l7fb4xg28t', 'حبارة phaser3435', 'عليه سطر بيع'),
  ('cmuwlatf5000104icyqvb3mn0', 'cmvwa2662000008k3k4p6jhfw', 'كيوسيرا', 'الأقدم، وبلا مراجع'),
  ('cmwn9r7o4000i08l3q2iz4i67', 'cmwn8r2du000808l30sem8gku', 'كيوسيرا مالتي', 'الأقدم، وبلا مراجع'),
  ('cmwn9r7o4000i08l3q2iz4i67', 'cmwn8jpnc000808jqmc23d1h7', 'كيوسيرا مالتي', 'الأقدم، وبلا مراجع');

-- التقرير
\echo '=== الأزواج والرصيد قبل ==='
SELECT p.grp, p.keeper_id, k.name AS keeper_name, k."companyId",
       p.loser_id, l.name AS loser_name, p.why,
       coalesce((SELECT sum(quantity) FROM "WarehouseInventory" WHERE "productId" = p.keeper_id), 0) AS keeper_qty,
       coalesce((SELECT sum(quantity) FROM "WarehouseInventory" WHERE "productId" = p.loser_id), 0) AS loser_qty
FROM pairs p
LEFT JOIN "Product" k ON k.id = p.keeper_id
LEFT JOIN "Product" l ON l.id = p.loser_id
ORDER BY p.grp;

\echo '=== مراجع الزائد التي ستُنقل ==='
SELECT p.grp, p.loser_id,
       (SELECT count(*) FROM "SalesOrderItem"    t WHERE t."productId" = p.loser_id) AS sales_lines,
       (SELECT count(*) FROM "PurchaseOrderItem" t WHERE t."productId" = p.loser_id) AS purchase_lines,
       (SELECT count(*) FROM "StockMovement"     t WHERE t."productId" = p.loser_id) AS movements,
       (SELECT count(*) FROM "ReturnTransaction" t WHERE t."productId" = p.loser_id) AS returns,
       (SELECT count(*) FROM "Machine"           t WHERE t."productId" = p.loser_id) AS machines
FROM pairs p ORDER BY p.grp;

-- 1) مراجع الوثائق تنتقل للباقي (تاريخها يبقى كما هو، والاسم الظاهر يصبح اسم الباقي)
UPDATE "SalesOrderItem"    t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "PurchaseOrderItem" t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "ReturnTransaction" t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "TradeInItem"       t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "SparePartCustody"  t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "Machine"           t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "StockMovement"     t SET "productId" = p.keeper_id FROM pairs p WHERE t."productId" = p.loser_id;
UPDATE "SparePartCompatibility" t SET "sparePartId" = p.keeper_id FROM pairs p WHERE t."sparePartId" = p.loser_id;
UPDATE "SparePartCompatibility" t SET "machineModelId" = p.keeper_id FROM pairs p WHERE t."machineModelId" = p.loser_id;

-- 2) الرصيد ينتقل مستودعًا بمستودع (نفس المستودع = جمع، لا صف جديد)
UPDATE "WarehouseInventory" k
SET quantity = k.quantity + s.quantity
FROM (SELECT p.keeper_id, w."warehouseId", w.quantity
      FROM "WarehouseInventory" w JOIN pairs p ON w."productId" = p.loser_id) s
WHERE k."productId" = s.keeper_id AND k."warehouseId" = s."warehouseId";

INSERT INTO "WarehouseInventory" (id, "warehouseId", "productId", quantity, "updatedAt")
SELECT 'mrg' || replace(gen_random_uuid()::text, '-', ''), w."warehouseId", p.keeper_id, w.quantity, now()
FROM "WarehouseInventory" w JOIN pairs p ON w."productId" = p.loser_id
WHERE NOT EXISTS (SELECT 1 FROM "WarehouseInventory" k
                  WHERE k."productId" = p.keeper_id AND k."warehouseId" = w."warehouseId");

DELETE FROM "WarehouseInventory" w USING pairs p WHERE w."productId" = p.loser_id;

-- 3) الآن الزائد بلا رصيد وبلا مرجع
DELETE FROM "Product" x USING pairs p WHERE x.id = p.loser_id;

-- 4) التحقق
\echo '=== بعد التنفيذ ==='
SELECT (SELECT count(*) FROM "Product") AS products,
       (SELECT coalesce(sum(quantity), 0) FROM "WarehouseInventory") AS total_qty,
       (SELECT count(*) FROM "WarehouseInventory") AS inv_rows,
       (SELECT count(*) FROM "SalesOrderItem" t    WHERE NOT EXISTS (SELECT 1 FROM "Product" x WHERE x.id = t."productId")) AS orphan_sales,
       (SELECT count(*) FROM "PurchaseOrderItem" t WHERE NOT EXISTS (SELECT 1 FROM "Product" x WHERE x.id = t."productId")) AS orphan_purchases,
       (SELECT count(*) FROM "StockMovement" t     WHERE NOT EXISTS (SELECT 1 FROM "Product" x WHERE x.id = t."productId")) AS orphan_movements;

DO $$
DECLARE b_qty numeric; b_rows int; a_qty numeric; a_rows int; removed int;
BEGIN
  SELECT total_qty, inv_rows INTO b_qty, b_rows FROM baseline;
  SELECT coalesce(sum(quantity), 0), count(*) INTO a_qty, a_rows FROM "WarehouseInventory";
  SELECT count(DISTINCT loser_id) INTO removed FROM pairs;
  IF a_qty <> b_qty THEN
    RAISE EXCEPTION 'إجمالي كمية المخزون تغيّر: % <> %', a_qty, b_qty;
  END IF;
  IF a_rows <> b_rows - removed THEN
    RAISE EXCEPTION 'عدد صفوف المخزون % لا يساوي % ناقص %', a_rows, b_rows, removed;
  END IF;
END $$;

\if :apply
  \echo '=== apply=1: تثبيت ==='
  COMMIT;
\else
  \echo '=== apply=0 (افتراضي): لم يتغيّر شيء — ROLLBACK ==='
  ROLLBACK;
\endif
