# Supplier Payment POST 500 — Cause & Fix

## المشكلة
طلب:

`POST /api/suppliers/cmwdd2w99000008jnvila8d2d/payments`

كان يرجع `500 Internal Server Error` بعد سحب آخر تحديثات الريبو.

## السبب الحقيقي
آخر كوميت أضاف وحدة الخزينة (`treasury`) وعدّل مسار دفع الموردين في:

`src/app/api/suppliers/[id]/payments/route.ts`

أصبح المسار يستخدم:

- عمود `SupplierPayment.treasuryId`
- جدول `Treasury`
- جدول `TreasuryTransaction`
- دالتي `ensureDefaultTreasury()` و`postTreasuryTransaction()` من `src/lib/treasury.ts`

لكن الـ migration المسؤولة عن ذلك:

`prisma/migrations/20261129200000_treasury_module/migration.sql`

لم تكن مطبّقة على قاعدة البيانات. لذلك كان Prisma ينفّذ SQL يشير إلى جدول/عمود غير موجود، والـ route كان يمسك الخطأ ويرجع رسالة عامة `Failed to record supplier payment` مع حالة `500`.

> ملاحظة: الكود كان محدّثاً على Vercel، لكن قاعدة البيانات لم تكن محدّثة. هذا هو الفرق الذي سبّب الخطأ.

## الإصلاح
تم تطبيق الـ migration على قاعدة البيانات:

```bash
npx prisma migrate deploy
```

ثم أُعيد توليد Prisma Client محلياً بعد سحب التغييرات (Vercel يعمل هذا تلقائياً عبر `postinstall` / `build`):

```bash
npx prisma generate
```

ثم تم التأكد من الحالة:

```bash
npx prisma migrate status
```

النتيجة:

```text
Database schema is up to date!
```

الآن يوجد:

- `Treasury`
- `TreasuryTransaction`
- `SupplierPayment.treasuryId`
- باقي أعمدة `CustomerPayment` / `Settlement` / `Expense` المرتبطة بالخزينة

## لماذا هذا أفضل حل من ناحية الأداء؟
- لا يوجد workaround في وقت الطلب، ولا استعلامات إضافية لكل دفعة.
- لا يوجد تعطيل لمحاسبة الخزينة أو فصلها عن الدفع.
- قاعدة البيانات تصبح متوافقة مع الكود المنشور، فتختفي الـ 500 من أول طلب.
- الـ migration نفسها idempotent وتستخدم `IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`، فتطبيقها آمن على البيئات التي كانت متزامنة جزئياً.

## نتيجة متوقعة بعد النشر
`POST /api/suppliers/[id]/payments` سينشئ:

1. سجل دفع للمورد.
2. خزينة افتراضية للشركة إن لم تكن موجودة.
3. قيد خزينة `OUT` من نوع `PAYMENT` مرتبط بسجل الدفع.
4. تحديث رصيد الخزينة داخل نفس الـ transaction.

## منع تكرار المشكلة
بعد أي `git pull` فيه ملفات تحت `prisma/migrations`، لازم تشغيل:

```bash
npx prisma generate
npx prisma migrate deploy
```

قبل اختبار المسارات الجديدة أونلاين. Vercel ينشر الكود ويعيد توليد الـ client تلقائياً؛ لكنه لا يطبّق Prisma migrations تلقائياً.

## تقوية إضافية ضد أخطاء 500 مشابهة
بعد تطبيق الـ migration، تم تقوية المسارات المرتبطة بالخزينة ضد الحالات التي قد تظل تظهر كـ 500:

- إنشاء الخزينة الافتراضية `MAIN` أصبح `upsert`، فلا يفشل عند إنشاء خزينة متزامنة من أكثر من طلب (unique constraint على `companyId + code`).
- ترقيم الإذن `nextVoucherNumber()` يأخذ advisory lock داخل الـ transaction، فلا يتكرر رقم الإذن تحت ضغط الطلبات المتزامنة.
- قيم `partyType` و`voucherType` و`reason` تُتحقق قبل تمريرها لـ Prisma، فأي payload غير صالح يرجع `400` بدل خطأ تحقق Prisma إلى `500`.
- `treasuryId` يُتحقق أنه يخص الشركة المختارة وأنه نشط قبل الحفظ في دفع العملاء/الموردين والمصروفات والتسويات، فيرجع `400 TREASURY_INVALID` بدل خطأ FK أو 500.
- `TreasuryError` في مسار التسويات يُترجم الآن إلى status/code واضحين بدل أن يمر عبر معالج الأخطاء العام.
- أخطاء تحقق Prisma نفسها تُحوّل الآن إلى `VALIDATION_FAILED` في `src/lib/api-errors.ts`.

## ملفات مرتبطة
- `src/app/api/suppliers/[id]/payments/route.ts`
- `src/app/api/customers/[id]/payments/route.ts`
- `src/app/api/expenses/route.ts`
- `src/app/api/settlements/[id]/route.ts`
- `src/app/api/treasury/transactions/route.ts`
- `src/app/api/treasury/transactions/[id]/route.ts`
- `src/lib/treasury.ts`
- `src/lib/api-errors.ts`
- `prisma/schema.prisma`
- `prisma/migrations/20261129200000_treasury_module/migration.sql`
