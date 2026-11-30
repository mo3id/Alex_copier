# مراجعة منطق البيع الداخلي (Intercompany Sale)

## الخلاصة
البيع الداخلي مطبّق كوحدة `intercompany` / `InterCompanyInvoice` وليس كـ `internalSale`. المسار الأساسي (إنشاء فاتورة، تحويل مخزون من شركة المصدر، استلامه في شركة الوجهة، ثم صرفه للعميل) موجود ويعمل، لكن المنطق **ليس كاملاً** ويحتاج ضبطاً في عدة نقاط حرجة.

تم في هذه الجولة إصلاح أخطر المشاكل التي تفسد البيانات أو تمنع التعديل/الحذف بطريقة آمنة. ما زال هناك عمل متبقٍ في المحاسبة/الخزينة، الهيكلية، الصلاحيات، والتقارير، وهو موثّق أدناه كقائمة مهام.

## أين يقع المنطق
- إنشاء البيع الداخلي: `src/app/api/sales/intercompany/route.ts`
- تعديل البيع الداخلي: `src/app/api/sales/intercompany/[id]/route.ts`
- شاشة المبيعات ونموذج البيع الداخلي: `src/app/(dashboard)/sales/page.tsx`
- شاشة المشتريات وتبويب البيع الداخلي: `src/app/(dashboard)/purchases/page.tsx`
- تغذية تبويب المشتريات: `src/lib/purchases-feed.ts`
- النموذج في Prisma: `prisma/schema.prisma` عند `model InterCompanyInvoice`
- مسارات البيع العامة (التي كانت تؤثر على فواتير البيع الداخلي بالخطأ): `src/app/api/sales/[id]/route.ts`
- منطق المخزون: `src/lib/stock-movement-helper.ts`
- منطق رصيد تحت الحساب: `src/lib/customer-credit.ts`
- الاختبارات: `tests/api/intercompany-stock-guard.test.ts` و`tests/sales-negative-stock-intercompany.test.ts`

## ما الذي كان يعمل أصلاً
- إنشاء `SalesOrder` لشركة الوجهة بحالة `CONFIRMED`.
- إنشاء `InterCompanyInvoice` وربطها بـ `salesOrderId`.
- حركات مخزون: `INTER_COMPANY_OUT` من المصدر، `INTER_COMPANY_IN` للوجهة، ثم `SALE_OUT` للعميل.
- سياسة الرصيد السالب تُقرأ من شركة المصدر، مع دعم تأكيد العجز عبر `allowNegativeStock`.
- حارس الوجهة يمنع نفاد المخزون عند صرف الكميات المستلمة داخلياً.
- تحديث الفاتورة يعكس الحركات القديمة ثم يعيد تطبيقها داخل نفس الـ transaction.
- القيود المحاسبية تُنشأ للشركتين، ويُحدَّث `CustomerLedger` للعميل.
- `ACCOUNT_CHART_MISSING` و`WAREHOUSE_NOT_FOUND` و`INSUFFICIENT_STOCK` معالجة كأخطاء 400/409 وليست 500.

## المشاكل المؤكدة قبل الإصلاح
| الخطورة | المشكلة | الأثر |
|---|---|---|
| حرجة | مسار الحذف العام `DELETE /api/sales/[id]` كان يعمل على فواتير البيع الداخلي | يحذف `SalesOrder`، ويترك `InterCompanyInvoice` بلا أمر مرتبط، ولا يعيد حركة `INTER_COMPANY_OUT`، ويترك القيود المحاسبية |
| حرجة | تعديل البيع الداخلي كان يحذف كل `CustomerPayment` التي تحتوي على رقم الأمر في ملاحظاتها | أي دفعة يدوية لاحقة للعميل تُمحى عند كل تعديل |
| عالية | `costPrice` كان يأتي من العميل ويُستخدم مباشرة في قيود التكلفة والمخزون | إمكانية التلاعب بقيم COGS والمخزون |
| عالية | `internalPaidAmount` كان يقبل قيماً سالبة | قيد نقدي سالب وتخزين قيمة غير منطقية |
| عالية | حساب الخصم/الضريبة مختلف بين POST وPUT | نفس الفاتورة قد تتغير قيمتها بعد تعديل بدون تغيير واضح في الواجهة |
| عالية | واجهة المبيعات لا تُعيد `internalPaymentMethod` و`internalPaidAmount` في DTO القائمة | فتح فاتورة داخلية للتعديل من تبويب المبيعات يعيدها إلى `CREDIT` وصفر دفعة داخلية |
| متوسطة | التحقق من المنتج يتم بالوجود فقط، دون `Product.companyId == fromCompanyId` | تعديل مخزون شركة من منتج شركة أخرى ممكن عبر API |
| متوسطة | لا يوجد company-scope صارم في مسارات البيع الداخلي وقوائم المبيعات/المشتريات | مستخدم مقيد بشركة قد يقرأ/ينشئ عبر شركات أخرى |
| متوسطة | لا يوجد ربط بـ Treasury ولا تحديث لـ `Account.balance` | الكاش الداخلي غير ظاهر في تقرير النقدية، والقيود لا تُحدّث أرصدة الحسابات |
| متوسطة | `salesOrderId` و`purchaseOrderId` في `InterCompanyInvoice` حقول نصية بلا FK أو فهرس | سجلات يتيم بعد الحذف/إعادة الضبط |
| منخفضة | أرقام الفواتير والقيود تعتمد على `Date.now().toString().slice(-5)` بلا unique constraint | تصادم محتمل تحت التزامن |

## ما تم إصلاحه في هذه الجولة
1. منع التلاعب بالمسار العام:
   - `src/app/api/sales/[id]/route.ts` يفحص الآن `InterCompanyInvoice.salesOrderId` قبل PUT وDELETE.
   - أي محاولة لتعديل/حذف فاتورة داخلية عبر المسار العام ترجع `409 INTERCOMPANY_USE_DEDICATED_ROUTE`.
   - زر الحذف مخفي الآن في شاشة المبيعات لصفوف البيع الداخلي: `src/app/(dashboard)/sales/page.tsx`.

2. حماية دفوعات العميل عند التعديل:
   - دفوعات البيع الداخلي الجديدة تُوسم الآن ببادئة `[IC] <invoiceNumber>`.
   - `PUT /api/sales/intercompany/[id]` يحذف فقط الدفوعات التي أنشأها نفس البيع الداخلي، ويحتفظ بالدفوعات اليدوية اللاحقة.
   - حساب الدين الأصلي عند العكس يستخدم دفوعات البيع الداخلي فقط، لا `SalesOrder.paidAmount` الكلي، حتى لا تُلغى الدفوعات اليدوية.
   - حالة `CASH` استُثنيت صراحةً لأن الإنشاء لا يُنشئ `CustomerPayment` للجزء النقدي؛ لذلك لا يُعكس دين لم يُنشأ أصلاً.
   - الملفات: `src/lib/customer-credit.ts`، `src/app/api/sales/intercompany/route.ts`، `src/app/api/sales/intercompany/[id]/route.ts`.

3. ضبط القيم العددية:
   - رفض `costPrice` سالب في POST وPUT.
   - تحويل `internalPaidAmount` السالب إلى صفر وتقييده بـ `internalTotal`.
   - توحيد حساب الخصم والضريبة بين POST وPUT، مع تقريب واحد على منزلتين عشريتين.

4. منع فقدان شروط الدفع الداخلية عند التعديل من شاشة المبيعات:
   - `src/app/api/sales/route.ts` يُعيد الآن `internalPaymentMethod` و`internalPaidAmount` و`invoiceNumber` ضمن DTO البيع الداخلي.
   - `openEdit()` في شاشة المبيعات يقرأ القيم المحفوظة بدل فرض `CREDIT` وصفر.

5. اختبارات:
   - أُضيفت تغطية لرفض `costPrice` السالب، وتجبير `internalPaidAmount` السالب على صفر، وتوافق اختبارات الدفوعات الجديدة.
    - `npm test -- tests/api/intercompany-stock-guard.test.ts tests/sales-negative-stock-intercompany.test.ts tests/sales-negative-stock-edit.test.ts tests/sales-negative-stock-route.test.ts tests/api/sales-stock-company-scope.test.ts tests/api/sales-no-warehouse.test.ts` → 33/33 نجحت.
    - `npx tsc --noEmit` نجح، و`npx eslint` على الملفات المعدّلة نظيف.
    - `npm test` الكامل: 1741/1758 نجحت؛ الـ 17 فشل المتبقية في `users-route.test.ts` و`purchases-stock-receive.test.ts` فقط، وهي خارج نطاق البيع الداخلي.

## تحديثات إضافية لضبط المسارات الثلاثة
- عكس ديون اللوجيك الداخلي لم يعد يحسب الرصيد تحت الحساب مرتين، مع اختبار مخصص لذلك في `tests/api/intercompany-stock-guard.test.ts`.
- كل دفوعات البيع الداخلي والبيع العادي المولّدة تلقائياً أصبحت مقفلة ضد التعديل/الحذف، مع وسم `[IC]` و`[SO]` بدل الاعتماد على نص الملاحظة العام.
- التحقق من المنتجات أصبح مقيداً بالشركة في مسارات المبيعات والبيع الداخلي، فلا يمكن سحب منتج من شركة أخرى.
- سداد الأقساط أصبح idempotent؛ إعادة إرسال نفس القسط لا تزيد `paidAmount` ولا دين العميل، مع اختبار `tests/api/sales-installments-replay.test.ts`.
- المرتجعات توقّف انتقالات الحالة غير الصالحة، وتطبّق/تعكس دين العميل مع المخزون، ولم يعد حذف مرتجع معتمد يترك الدين خطأً.
- طباعة فاتورة الاستبدال تخصم قيمة الاستبدال من المبلغ المستحق، وتعديل المبيعات يحفظ تاريخ الفاتورة المُدخل.
- سداد الفاتورة العادية يستخدم الرصيد الفعلي بعد المرتجعات وقيمة الاستبدال، ويرفض تواريخ الدفع غير الصالحة ويمنع تحويل القيد لشركة أخرى عبر الطلب.
- أرقام فواتير وقيود البيع الداخلي أصبحت مولّدة بمعرّف عشوائي داخل نفس العملية لتقليل التصادم تحت التزامن.
- إضافة صفحة «الشروحات» داخل السيستم على `/guides` مع دليل بحثي لكل عمليات المبيعات والاستبدال والبيع الداخلي وباقي الوحدات.

## المهام المتبقية
### P0 — سلامة البيانات
- [ ] إضافة حماية مماثلة في مسارات `reset-transactions` حتى لا تُحذف `SalesOrder` وتبقى `InterCompanyInvoice` يتيمة.
- [ ] إضافة فهرس/علاقة واضحة لـ `InterCompanyInvoice.salesOrderId` و`purchaseOrderId`، مع `onDelete: SetNull` أو تنظيف صريح.
- [ ] إضافة migration idempotent للنموذج والحقول الداخلية، لأن الاعتماد الحالي على `prisma db push` لا يضمن بيئة نظيفة عبر `migrate deploy`.
- [ ] إضافة `@@unique(invoiceNumber)` و`@@unique([companyId, entryNumber])`، وفهرسة `salesOrderId` و`referenceId`.

### P1 — المحاسبة والخزينة
- [ ] استبدال `costPrice` القادم من العميل بـ `Product.purchasePrice` من شركة المصدر، أو السماح صراحةً بقيمة مُطهَّرة ومُقربَّة على الخادم مع تسجيل مصدر القيمة.
- [ ] استدعاء `postTreasuryTransaction()` للدفع الداخلي النقدي للشركتين، وتخزين `treasuryId` في `CustomerPayment`.
- [ ] تحديث `Account.balance` عند إنشاء/حذف قيود البيع الداخلي، وليس `CustomerLedger` فقط.
- [ ] إضافة قيد واضح للمدفوع/المستحق بين الشركتين (payable في الوجهة مقابل receivable في المصدر).

### P2 — الواجهة والصلاحيات والتقارير
- [ ] تخزين أسعار البنود الداخلية نفسها بدل إعادة حسابها من tiers ثابتة عند كل تعديل
 في شاشتي المبيعات والمشتريات.
- [ ] توحيد صلاحية التعديل: إما `sales.edit` فقط، أو إضافة صلاحية `intercompany.edit` واستخدامها في الشاشتين.
- [ ] تطبيق `companyScopeFilter` / `canActOnCompany` على قوائم البيع الداخلي والمبيعات والمشتريات.
- [ ] إضافة تقرير بيع داخلي يقرأ `InterCompanyInvoice` والقيود والحركات، وجعل كشف العميل company-aware.
- [ ] تحديث `DISCOVERY-workshop-spare-parts.md` الذي ما زال يقول إن حارس الوجهة غير موجود.

## ملاحظة مهمة
المنطق الآن آمن للاستخدام اليومي في الإنشاء والتعديل، لكنه **ليس مكتملاً محاسبياً**. لا تعتمد على أرقام الخزينة/الحسابات العامة لتقارير البيع الداخلي قبل تنفيذ مهام P1.
