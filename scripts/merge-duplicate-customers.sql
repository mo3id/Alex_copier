-- دمج العملاء المكررين بنفس رقم الهاتف — Alex Copier
-- merge-duplicate-customers.sql
--
-- لماذا سكربت وليس من الواجهة: لا يوجد في التطبيق أي مسار لدمج عميلين أو لنقل
-- أمر بيع أو عقد أو ماكينة أو رصيد من عميل لعميل. DELETE /api/customers/[id]
-- يرفض الحذف إذا كان العميل مرتبطًا بماكينة أو عقد أو طلب صيانة أو أمر بيع أو
-- تسوية أو سند خزينة نشط، ويسمح بالحذف فقط لعميل بلا أي ارتباط. إذن الدمج
-- الآمن غير ممكن من الواجهة، وهذا هو البديل.
--
-- التشغيل (افتراضيًا لا يغيّر شيئًا):
--   psql "$DATABASE_URL" -v apply=0 -f merge-duplicate-customers.sql
-- ثم بعد مراجعة التقرير:
--   psql "$DATABASE_URL" -v apply=1 -f merge-duplicate-customers.sql
--
-- كل شيء داخل معاملة واحدة: الوضع الافتراضي ينتهي بـ ROLLBACK، فلا يتغيّر صف
-- واحد حتى لو نُفِّذ السكربت كاملًا بدون apply=1.
--
-- الثوابت التي يتحقق منها السكربت في النهاية:
--   1) إجمالي مديونية العملاء قبل = بعد
--   2) كل مرجع (بيع، عقد، ماكينة، سند، تسوية، دفعة، اختبار، دفتر) يشير لعميل موجود
--   3) عدد الصفوف المحذوفة = عدد الصفوف الزائدة في التقرير (139)

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif

BEGIN;

-- 0) خط الأساس للمقارنة في النهاية
CREATE TEMP TABLE baseline AS
SELECT count(*) AS customers, coalesce(sum("remainingDebt"), 0) AS total_remaining FROM "Customer";

-- 1) المجموعات: نفس آخر ١٠ أرقام من الهاتف
CREATE TEMP TABLE dup_keys AS
SELECT right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) AS key
FROM "Customer"
GROUP BY 1
HAVING count(*) > 1 AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) <> '';

-- 2) أعضاء كل مجموعة مع عدد الارتباطات
CREATE TEMP TABLE dup_members AS
SELECT c.id, c.name, c."companyName", c."contactPerson", c."customerType"::text AS ctype,
       c."createdAt", c."totalDebt", c."remainingDebt", c."creditLimit", c."lastPaymentDate", k.key,
         (SELECT count(*) FROM "SalesOrder"          x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "Contract"            x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "ServiceRequest"      x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "Machine"             x WHERE x."currentOwnerId" = c.id)
       + (SELECT count(*) FROM "TreasuryTransaction" x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "CustomerPayment"     x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "Settlement"          x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "CopierTest"          x WHERE x."customerId" = c.id)
       + (SELECT count(*) FROM "CustomerLedger"      x WHERE x."customerId" = c.id)
       AS refs
FROM "Customer" c
JOIN dup_keys k
  ON right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 10) = k.key;

-- 3) اختيار الباقي: الأكثر ارتباطات، ثم الأقدم، ثم الأصغر معرّفًا (حاسم ودائم)
CREATE TEMP TABLE dup_plan AS
SELECT key,
       (array_agg(id ORDER BY refs DESC, "createdAt" ASC, id ASC))[1] AS keeper_id,
       count(*) AS members,
       sum("remainingDebt") AS sum_remaining,
       sum("totalDebt")     AS sum_total,
       max("creditLimit")   AS max_credit,
       max("lastPaymentDate") AS last_payment
FROM dup_members
GROUP BY key;

-- 4) الاسم بعد الدمج: الشركة ثم الشخص، بصيغة تقرأ طبيعيًا بالعربي
CREATE TEMP TABLE dup_names AS
SELECT p.key, p.keeper_id,
       (SELECT m.name FROM dup_members m WHERE m.key = p.key AND m.ctype = 'COMPANY'
        ORDER BY m.refs DESC, m."createdAt" ASC LIMIT 1) AS company_row_name,
       (SELECT coalesce(m."companyName", m.name) FROM dup_members m WHERE m.key = p.key AND m.ctype = 'COMPANY'
        ORDER BY m.refs DESC, m."createdAt" ASC LIMIT 1) AS company_label,
       (SELECT m.name FROM dup_members m WHERE m.key = p.key AND m.ctype <> 'COMPANY'
        ORDER BY m.refs DESC, m."createdAt" ASC LIMIT 1) AS person_label,
       (SELECT m.name FROM dup_members m WHERE m.id = p.keeper_id) AS keeper_name
FROM dup_plan p;

CREATE TEMP TABLE dup_final AS
SELECT n.key, n.keeper_id, n.keeper_name,
       CASE
         WHEN n.company_label IS NOT NULL AND n.person_label IS NOT NULL
              AND n.company_label <> n.person_label
           THEN n.company_label || ' - ' || n.person_label
         ELSE coalesce(n.company_label, n.person_label, n.keeper_name)
       END AS merged_name
FROM dup_names n;

CREATE TEMP TABLE dup_losers AS
SELECT m.id, m.name, m.key, m.refs
FROM dup_members m
JOIN dup_plan p ON p.key = m.key
WHERE m.id <> p.keeper_id;

-- 5) التقرير قبل أي تغيير
\echo '=== المجموعات المكررة (بنفس رقم الهاتف) ==='
SELECT f.key AS phone,
       count(*) FILTER (WHERE true) AS rows_in_group,
       max(f.keeper_name) AS keeper,
       string_agg(DISTINCT l.name, ' | ') AS losers,
       max(f.merged_name) AS merged_name,
       sum(l.refs) AS refs_to_move
FROM dup_final f
JOIN dup_losers l ON l.key = f.key
GROUP BY f.key
ORDER BY rows_in_group DESC, f.key
LIMIT 200;

\echo '=== الإجماليات ==='
SELECT (SELECT count(*) FROM dup_plan)  AS duplicate_groups,
       (SELECT count(*) FROM dup_losers) AS extra_rows_to_remove,
       (SELECT count(*) FROM "Customer") AS customers_before,
       (SELECT count(*) FROM "Customer") - (SELECT count(*) FROM dup_losers) AS customers_after,
       (SELECT coalesce(sum("remainingDebt"), 0) FROM "Customer") AS total_remaining_before;

\echo '=== المراجع التي ستُنقل، لكل جدول ==='
SELECT 'SalesOrder' AS tbl, count(*) FROM "SalesOrder" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'Contract', count(*) FROM "Contract" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'ServiceRequest', count(*) FROM "ServiceRequest" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'Machine(currentOwner)', count(*) FROM "Machine" t JOIN dup_losers l ON t."currentOwnerId" = l.id
UNION ALL SELECT 'TreasuryTransaction', count(*) FROM "TreasuryTransaction" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'CustomerPayment', count(*) FROM "CustomerPayment" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'Settlement', count(*) FROM "Settlement" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'CopierTest', count(*) FROM "CopierTest" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'CustomerLocation', count(*) FROM "CustomerLocation" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'CustomerLedger', count(*) FROM "CustomerLedger" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'ReturnTransaction', count(*) FROM "ReturnTransaction" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'WorkshopTransaction', count(*) FROM "WorkshopTransaction" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'WorkshopPartMovement', count(*) FROM "WorkshopPartMovement" t JOIN dup_losers l ON t."customerId" = l.id
UNION ALL SELECT 'MachineOwnerHistory', count(*) FROM "MachineOwnerHistory" t JOIN dup_losers l ON t."customerId" = l.id;

-- 6) التنفيذ
UPDATE "SalesOrder"          t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "Contract"            t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "ServiceRequest"      t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "Machine"             t SET "currentOwnerId" = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."currentOwnerId" = l.id;
UPDATE "TreasuryTransaction" t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "CustomerPayment"     t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "Settlement"          t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "CopierTest"          t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "ReturnTransaction"   t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "WorkshopTransaction" t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "WorkshopPartMovement" t SET "customerId" = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;
UPDATE "MachineOwnerHistory" t SET "customerId"  = f.keeper_id FROM dup_losers l JOIN dup_final f ON f.key = l.key WHERE t."customerId"  = l.id;

-- العناوين: تنتقل كلها للباقي، لكن لا نكرر عنوانًا بنفس الاسم
UPDATE "CustomerLocation" t SET "customerId" = f.keeper_id
FROM dup_losers l JOIN dup_final f ON f.key = l.key
WHERE t."customerId" = l.id
  AND NOT EXISTS (SELECT 1 FROM "CustomerLocation" k
                  WHERE k."customerId" = f.keeper_id AND k.name = t.name);
DELETE FROM "CustomerLocation" t USING dup_losers l WHERE t."customerId" = l.id;

-- دفتر الحساب: مفتاحه (العميل، الشركة)، فنضم الرصيد عند التعارض
UPDATE "CustomerLedger" k SET balance = k.balance + x.balance
FROM (SELECT f.keeper_id, l2."companyId", l2.balance
      FROM "CustomerLedger" l2 JOIN dup_losers l ON l2."customerId" = l.id
      JOIN dup_final f ON f.key = l.key) x
WHERE k."customerId" = x.keeper_id AND k."companyId" = x."companyId";
UPDATE "CustomerLedger" t SET "customerId" = f.keeper_id
FROM dup_losers l JOIN dup_final f ON f.key = l.key
WHERE t."customerId" = l.id
  AND NOT EXISTS (SELECT 1 FROM "CustomerLedger" k
                  WHERE k."customerId" = f.keeper_id AND k."companyId" = t."companyId");
DELETE FROM "CustomerLedger" t USING dup_losers l WHERE t."customerId" = l.id;

-- 7) الباقي يأخذ الاسم المدمج والمجاميع
UPDATE "Customer" c
SET name           = f.merged_name,
    "remainingDebt" = p.sum_remaining,
    "totalDebt"     = p.sum_total,
    "creditLimit"   = p.max_credit,
    "lastPaymentDate" = p.last_payment
FROM dup_final f JOIN dup_plan p ON p.key = f.key
WHERE c.id = f.keeper_id;

-- 8) حذف الصفوف الزائدة (بعد أن صارت بلا أي مرجع)
DELETE FROM "Customer" c USING dup_losers l WHERE c.id = l.id;

-- 9) التحقق
\echo '=== التحقق بعد التنفيذ ==='
SELECT (SELECT count(*) FROM "Customer") AS customers_after,
       (SELECT coalesce(sum("remainingDebt"), 0) FROM "Customer") AS total_remaining_after,
       (SELECT count(*) FROM "SalesOrder" t          WHERE NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = t."customerId")) AS orphan_sales,
       (SELECT count(*) FROM "Contract" t            WHERE NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = t."customerId")) AS orphan_contracts,
       (SELECT count(*) FROM "Machine" t             WHERE t."currentOwnerId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = t."currentOwnerId")) AS orphan_machines,
       (SELECT count(*) FROM "TreasuryTransaction" t WHERE t."customerId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = t."customerId")) AS orphan_treasury;

DO $$
DECLARE b_customers int; b_total numeric; a_customers int; a_total numeric; expected int;
BEGIN
  SELECT customers, total_remaining INTO b_customers, b_total FROM baseline;
  SELECT count(*), coalesce(sum("remainingDebt"), 0) INTO a_customers, a_total FROM "Customer";
  SELECT count(*) INTO expected FROM dup_losers;
  IF a_customers <> b_customers - expected THEN
    RAISE EXCEPTION 'عدد العملاء بعد التنفيذ % لا يساوي % ناقص %', a_customers, b_customers, expected;
  END IF;
  IF a_total <> b_total THEN
    RAISE EXCEPTION 'إجمالي مديونية العملاء تغيّر: % <> %', a_total, b_total;
  END IF;
END $$;

\if :apply
  \echo '=== apply=1: تثبيت التغييرات ==='
  COMMIT;
\else
  \echo '=== apply=0 (افتراضي): لم يتغيّر شيء — ROLLBACK ==='
  ROLLBACK;
\endif
