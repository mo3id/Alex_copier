# مراجعة وتدقيق منطق البيع الداخلي (Intercompany Sales) وخطة التاسكات

> **نطاق المراجعة:** تم فحص جميع الملفات المرتبطة بالبيع الداخلي في الـ API، والـ Frontend، وقواعد البيانات، والتقارير المالية، والمخزون، ومدفوعات العملاء.

---

## 1. ملخص الوضع الحالي (ما هو منفّذ ويعمل بالفعل)

1. **إنشاء فاتورة البيع الداخلي (`POST /api/sales/intercompany`)** — [route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/sales/intercompany/route.ts):
   - يتحقق من وجود الشركتين (`fromCompanyId !== toCompanyId`) والعميل والمهندس (اختياري) وتبعية المنتجات لشركة المصدر (`companyId: fromCompanyId`).
   - ينشئ `SalesOrder` على شركة الوجهة (`toCompanyId`) + `InterCompanyInvoice` مرتبطة به عبر `salesOrderId`.
   - يطبق سياسة المخزون السالب الخاصة بـ **شركة المصدر فقط** (`getInventoryPolicy(fromCompanyId, tx)`) عبر `deductStockForSale` مع دعم `NEGATIVE_STOCK_CONFIRM_REQUIRED` وإعادة الإرسال بـ `allowNegativeStock: true`.
   - يسجل حركات المخزون الثلاث:
     - `INTER_COMPANY_OUT` من مستودع شركة المصدر
     - `INTER_COMPANY_IN` إلى مستودع شركة الوجهة
     - `SALE_OUT` من مستودع شركة الوجهة (ولا يطبق عليها رصيد سالب لأنها تصريف لنفس الوحدات المستلمة لتوّها).
   - يوزع تغطية فاتورة العميل عبر `computeCreditSplit` (خصم رصيد تحت الحساب أولاً ثم الدفع المقدم ثم المتبقي آجل) ويسجل `CustomerLedger` و `CustomerPayment` وحدث حالة الدفع `recalculatePaymentStatus`.
   - ينشئ قيدين محاسبيين (`JournalEntry`): قيد مبيعات وتكلفة في شركة المصدر، وقيد بيع وتكلفة بضاعة مباعة في شركة الوجهة.
2. **تعديل فاتورة البيع الداخلي (`PUT /api/sales/intercompany/[id]`)** — [[id]/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/sales/intercompany/%5Bid%5D/route.ts):
   - يعكس ديون العميل ومدفوعات `[IC]` الأصلية فقط (دون مسح دفعات العميل اليدوية اللاحقة) + يعكس القيود المحاسبية + يعكس حركات المخزون الثلاث بحارس يمنع الرصيد السالب عند إزالة `INTER_COMPANY_IN` + يعيد تطبيق الفاتورة المعدلة في معاملة ذرية واحدة (`$transaction`).
3. **حماية مسار المبيعات العام (`PUT/DELETE /api/sales/[id]`)** — [[id]/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/sales/%5Bid%5D/route.ts):
   - يمنع تعديل أو حذف فاتورة البيع الداخلي عبر مسار المبيعات العادي ويرد بـ `409 INTERCOMPANY_USE_DEDICATED_ROUTE`.
4. **عرض مزدوج في المبيعات والمشتريات**:
   - يظهر في صفحة المبيعات ([sales/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/sales/page.tsx)) بتمييز لوني `بيع داخلي`، وفي تبويب المشتريات الداخلية بصفحة المشتريات ([purchases/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/purchases/page.tsx)) عبر [purchases-feed.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/lib/purchases-feed.ts).
5. **الاختبارات الموجودة**:
   - [tests/sales-negative-stock-intercompany.test.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/tests/sales-negative-stock-intercompany.test.ts)
   - [tests/api/intercompany-stock-guard.test.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/tests/api/intercompany-stock-guard.test.ts)

---

## 2. الفجوات والمشاكل المكتشفة (لماذا اللوجيك غير مكتمل)

### أولوية حرجة (P0 — مشاكل وظيفية ومالية مباشرة)

1. **لا يوجد مسار لحذف فاتورة البيع الداخلي (`DELETE` غير موجود أصلاً)**
   - **الأثر:**
     - `DELETE /api/sales/[id]` يرفض حذف أي فاتورة بيع داخلي (`409 INTERCOMPANY_USE_DEDICATED_ROUTE`)، لكن `src/app/api/sales/intercompany/[id]/route.ts` يحتوي على `PUT` فقط ولا يحتوي على `DELETE`.
     - زر الحذف في `sales/page.tsx` (السطر 819) ينادي `/api/sales/${id}` فيفشل دائماً، وفي `purchases/page.tsx` لا يوجد زر حذف أساساً.
   - **المطلوب:** إضافة `DELETE` في `src/app/api/sales/intercompany/[id]/route.ts` يعكس المخزون والديون ومدفوعات `[IC]` والقيود ويحذف `InterCompanyInvoice` و`SalesOrder` (بعد التحقق من عدم وجود مرتجعات مقبولة)، وتوجيه `handleDelete` في المبيعات والمشتريات إليه.

2. **الفواتير الداخلية لا تدخل في تقارير الشركات والأرباح (`company/[id]/report` و `companies?withFinance=1`)**
   - **الأثر:**
     - [src/app/api/companies/[id]/report/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/companies/%5Bid%5D/report/route.ts) و [src/app/api/companies/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/companies/route.ts) يحسبان `salesOrders` و `purchaseOrders` فقط.
     - شركة الوجهة (`toCompanyId`) تسجّل إيراد البيع للعميل بالكامل **بدون خصم تكلفة الشراء الداخلي (`InterCompanyInvoice`)**، مما يضخّم صافي ربحها بشكل خاطئ.
     - شركة المصدر (`fromCompanyId`) يُخصم مخزونها **بدون احتساب إيراد البيع الداخلي** في تقريرها المالي ولا التدفق النقدي الداخلي.
   - **المطلوب:** دمج `InterCompanyInvoice` في تقرير كل شركة (إيراد بيع داخلي + تحصيل نقدي داخلي لـ `fromCompanyId`، وتكلفة شراء داخلي + مدفوع نقدي داخلي لـ `toCompanyId`) مع توضيحها في بند مستقل في قائمة الدخل والموقف النقدي.

3. **ضَياع السعر الداخلي الفعلي والتكلفة وبيانات الدفع الداخلي عند التعديل**
   - **الأثر:**
     - نموذج `InterCompanyInvoice` في [schema.prisma](file:///f:/Alex_copier/alex-copier-rho.vercel/prisma/schema.prisma#L942-L958) يخزّن `total` الإجمالي فقط بدون بنود، بينما `SalesOrderItem` يخزّن `unitPrice` (سعر العميل) فقط.
     - عند فتح التعديل (`openEdit` في [sales/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/sales/page.tsx#L554-L596) و `openEditIc` في [purchases/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/purchases/page.tsx#L544-L580))، يُعاد تخمين `internalPrice` و`costPrice` من كتالوج المنتج الحالي بدلاً من القيم الفعلية المحفوظة.
     - كما أن `GET /api/sales` ([src/app/api/sales/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/sales/route.ts#L51-L65)) لا يُرجع `internalPaymentMethod` ولا `internalPaidAmount`، لذلك `sales/page.tsx` السطر 570 يصفّرهم عند فتح التعديل إلى `"CREDIT"` و`""`!
   - **المطلوب:** حفظ `internalPrice` و`costPrice` في بنود الفاتورة (على `SalesOrderItem` أو جدول `InterCompanyInvoiceItem`)، وإرجاع `internalPaymentMethod` و`internalPaidAmount` في `GET /api/sales` وفي `GET /api/sales/[id]`.

4. **تعديل فاتورة بيع داخلي مسموح رغم وجود مرتجعات مقبولة (`HAS_ACTIVE_RETURNS`)**
   - **الأثر:**
     - `PUT /api/sales/[id]` يمنع تعديل الفاتورة العادية إذا كانت عليها مرتجعات `APPROVED` أو `COMPLETED`، لكن `PUT /api/sales/intercompany/[id]` لا يتحقق من `returns` نهائياً.
   - **المطلوب:** إضافة نفس حارس `HAS_ACTIVE_RETURNS` في `PUT` و`DELETE` الخاصين بالبيع الداخلي.

---

### أولوية متوسطة (P1 — تكامل المحاسبة والخزينة وتصفير البيانات والواجهة)

5. **عدم ربط البيع الداخلي بوحدة الخزينة (`Treasury` / `TreasuryTransaction`)**
   - **الأثر:** عند الدفع النقدي من العميل أو السداد النقدي الداخلي بين الشركتين، تُنشأ `JournalEntry` على كود `1001` فقط ولا تتأثر أرصدة الخزائن في جدول `Treasury` ولا تظهر أي حركة في سجل الخزينة.
   - **المطلوب:** عند وجود تحصيل نقدي فعلي من العميل (`split.cashUpfront` أو `CASH`) أو سداد نقدي داخلي، تسجيل حركة خزينة اختيارية/تلقائية (أو ربط صريح بالخزينة المختارة في الفورم) مع عكسها عند التعديل أو الحذف.

6. **التكامل المحاسبي (`JournalEntry`) واستخدام حساب ذمم الشركات الشقيقة**
   - **الأثر:**
     - في شركة المصدر: عند البيع الداخلي الآجل (`CREDIT`) يُرمى الدين على حساب `1100` (ذمم العملاء الخارجيين)، مما يخلط مستحقات الشركات الشقيقة مع مديونيات العملاء.
     - في شركة الوجهة: القيد لا يسجل التزام الشراء الداخلي (`دائن: الموردين/الشركة الشقيقة` أو `النقدية` عند الدفع الداخلي `internalPaidAmount`)، بل يقيد فقط `COGS` مدين و`Inventory` دائن بقيمة `internalTotal` — وبالتالي **سداد الشركة الوجهة للشركة المصدر (`internalPaidAmount`) لا يظهر محاسبياً في دفاتر شركة الوجهة إطلاقاً!**
   - **المطلوب:** إنشاء حسابات بين الشركات (`Intercompany Receivable` / `Intercompany Payable`) وإثبات قيد الشراء الداخلي + السداد الداخلي في دفاتر شركة الوجهة بشكل متوازن.

7. **دعم تأكيد الرصيد السالب (`allowNegativeStock`) وخصم النسبة في شاشة المشتريات**
   - **الأثر:**
     - في [purchases/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/purchases/page.tsx#L582-L620): `handleInterSave` لا تتعامل مع `NEGATIVE_STOCK_CONFIRM_REQUIRED` (على عكس `sales/page.tsx` السطر 887)، كما أن قائمة المنتجات في السطر 1491 تعرض كل المنتجات دون فلترة بشركة المصدر `interForm.fromCompanyId`، وتثبّت `discountType: "FIXED"` في السطر 601.
     - في [sales/page.tsx](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/(dashboard)/sales/page.tsx): واجهة البيع الداخلي لا توفر اختيار `discountType` (`FIXED` / `PERCENTAGE`) وتستخدم خريطة `COMPANY_ORDER_TIERS` ثابتة لمعرفات الشركات (`company1/2/3`).
   - **المطلوب:** توحيد مكون/نموذج البيع الداخلي بين `sales/page.tsx` و `purchases/page.tsx` ودعم `confirmNegativeStock` وفلترة منتجات شركة المصدر.

8. **تصفير معاملات الشركة (`POST /api/companies/[id]/reset-transactions`)**
   - **الأثر:** [reset-transactions/route.ts](file:///f:/Alex_copier/alex-copier-rho.vercel/src/app/api/companies/%5Bid%5D/reset-transactions/route.ts#L63-L83) لا يحذف `InterCompanyInvoice` ولا `JournalEntry` ولا `TreasuryTransaction` عند تصفير الشركة، فتبقى فواتير داخلية وقيود يتيمة في قاعدة البيانات.
   - **المطلوب:** حذف `InterCompanyInvoice` و`JournalEntry` الخاصة بالشركة أثناء التصفير.

---

### أولوية منخفضة / تحسينات (P2 — صلاحيات وطباعة ومرتجعات)

9. **التحقق من صلاحية المستخدم على الشركتين (`fromCompanyId` و `toCompanyId`)**
   - **الأثر:** المسار يفحص `requireAction("sales", "add"/"edit")` فقط دون `canActOnCompany(actor, fromCompanyId)` و`canActOnCompany(actor, toCompanyId)`، مما يسمح لمستخدم مقيد بشركة واحدة بتنفيذ تحويل من/إلى شركة أخرى عبر الـ API مباشرة.
   - **المطلوب:** السماح بالبيع الداخلي فقط لمن يملك صلاحية على الشركتين أو للمدير العام (`isGroupLevelActor`).

10. **المرتجعات والطباعة الخاصة بالبيع الداخلي**
    - طباعة الفاتورة (`/api/invoices?type=sale&id=...`) لا تدعم طباعة مستند التحويل/الفاتورة الداخلية بين الشركتين (`type=intercompany`)، بل تطبع فاتورة العميل فقط.
    - مرتجع المبيعات (`SALE_RETURN`) على فاتورة بيع داخلي يعيد البضاعة لمستودع شركة الوجهة فقط دون تسوية الفاتورة الداخلية مع شركة المصدر.

---

## 3. قائمة التاسكات المقترحة للتنفيذ بالترتيب

| # | التاسك | الملفات المستهدفة | الأولوية |
|---|--------|-------------------|----------|
| 1 | إضافة `DELETE /api/sales/intercompany/[id]` (عكس مخزون + ديون + دفعات `[IC]` + قيود + حذف) وربطه بصفحتي المبيعات والمشتريات | `src/app/api/sales/intercompany/[id]/route.ts`, `sales/page.tsx`, `purchases/page.tsx` | P0 |
| 2 | حفظ `internalPrice` و`costPrice` في بنود الفاتورة، وإرجاع `internalPaymentMethod` و`internalPaidAmount` في `GET /api/sales` | `prisma/schema.prisma`, `intercompany/route.ts`, `intercompany/[id]/route.ts`, `sales/route.ts` | P0 |
| 3 | منع تعديل/حذف البيع الداخلي عند وجود مرتجعات مقبولة (`HAS_ACTIVE_RETURNS`) | `src/app/api/sales/intercompany/[id]/route.ts` | P0 |
| 4 | احتساب `InterCompanyInvoice` في تقارير الشركات وملخصات الأرباح والموقف النقدي | `src/app/api/companies/[id]/report/route.ts`, `src/app/api/companies/route.ts` | P0 |
| 5 | تصحيح القيود المحاسبية لشركة الوجهة (إثبات الشراء الداخلي والسداد الداخلي والذمم البينية) | `src/app/api/sales/intercompany/route.ts`, `intercompany/[id]/route.ts` | P1 |
| 6 | ربط التحصيل والسداد النقدي في البيع الداخلي بسجل الخزينة (`TreasuryTransaction`) مع دعم العكس | `src/app/api/sales/intercompany/route.ts`, `intercompany/[id]/route.ts`, `src/lib/treasury.ts` | P1 |
| 7 | توحيد نموذج تعديل البيع الداخلي بين `sales` و`purchases` وإضافة `allowNegativeStock` replay وفلترة منتجات شركة المصدر | `src/app/(dashboard)/sales/page.tsx`, `src/app/(dashboard)/purchases/page.tsx` | P1 |
| 8 | تحديث `reset-transactions` لحذف `InterCompanyInvoice` و`JournalEntry` | `src/app/api/companies/[id]/reset-transactions/route.ts` | P1 |
| 9 | إضافة فحص صلاحية الشركتين (`canActOnCompany` / `isGroupLevelActor`) في مسارات البيع الداخلي | `src/app/api/sales/intercompany/route.ts`, `intercompany/[id]/route.ts` | P2 |
| 10 | دعم طباعة مستند البيع الداخلي (`type=intercompany`) وتحديث اختبارات `Vitest` لجميع الحالات السابقة | `src/app/api/invoices/route.ts`, `tests/` | P2 |
