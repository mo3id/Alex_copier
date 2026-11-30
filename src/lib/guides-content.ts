export type GuideItem = {
  id: string;
  category: string;
  title: string;
  summary: string;
  screens: string[];
  steps: string[];
  effects: string[];
  note?: string;
};

type LocaleGuides = {
  title: string;
  subtitle: string;
  search: string;
  count: string;
  screensLabel: string;
  stepsLabel: string;
  effectsLabel: string;
  noteLabel: string;
  empty: string;
  sections: GuideItem[];
};

export const guides: Record<"ar" | "en", LocaleGuides> = {
  ar: {
    title: "الشروحات",
    subtitle: "دليل عملي لكل عملية في السيستم: من أين تبدأ، وأين تظهر، وما الذي تتأثر به.",
    search: "ابحث عن عملية (مبيعات، استبدال، بيع داخلي، مرتجع، خزينة...)",
    count: "عدد الشروحات",
    screensLabel: "من أين تتم",
    stepsLabel: "كيف تتعمل",
    effectsLabel: "أين تُسجَّل وما الذي يتأثر",
    noteLabel: "تنبيه مهم",
    empty: "لا توجد نتيجة مطابقة. جرّب كلمة أخرى.",
    sections: [
      {
        id: "regular-sale",
        category: "المبيعات",
        title: "طلب مبيعات عادي",
        summary: "فاتورة بيع للعميل من مخزون الشركة، نقداً أو على الحساب أو بالتقسيط.",
        screens: ["المبيعات", "العملاء", "المخزون", "التقارير"],
        steps: [
          "افتح «المبيعات» واضغط «طلب مبيعات جديد».",
          "اختر الشركة والعميل ونوع الفاتورة وطريقة الدفع والتاريخ.",
          "أضف الأصناف والكميات والأسعار. الخصم إما قيمة ثابتة أو نسبة، والضريبة تُحسب بعد الخصم.",
          "لو للعميل رصيد تحت الحساب يُستهلك تلقائياً قبل أي دفعة نقدية أو دين.",
          "أكد الحفظ. لو المخزون لا يكفي يظهر تنبيه عجز وتستطيع المتابعة فقط بعد تفعيل السماح بالرصيد السالب.",
        ],
        effects: [
          "يُخصم المخزون من المستودع الرئيسي للشركة ويُنشأ سند حركة بيع.",
          "يُحدَّث دين العميل: المتبقي يزيد في الديون، والرصيد تحت الحساب يُستهلك ويُسجَّل كدفعة.",
          "تظهر الفاتورة في كشف حساب العميل وفي قائمة المبيعات وطباعة الفاتورة.",
          "تُرسل إشعارات للجهات المرتبطة بالبيع.",
        ],
        note: "التعديل والحذف متاحان فقط ما لم تكن للفاتورة مرتجعات مقبولة.",
      },
      {
        id: "trade-in-sale",
        category: "المبيعات",
        title: "فاتورة استبدال",
        summary: "بيع جهاز أو صنف جديد مقابل جهاز قديم يأخذه العميل كقيمة استبدال.",
        screens: ["المبيعات", "منتجات الاستبدال", "المخزون", "كشف العميل"],
        steps: [
          "من «المبيعات» اضغط «إضافة فاتورة استبدال».",
          "أدخل الأصناف المباعة كما في أي فاتورة، ثم أضف كل قطعة مستبدلة وكميتها وقيمتها.",
          "قيمة الاستبدال تُخصم قبل الرصيد تحت الحساب وقبل أي دفعة نقدية.",
          "احفظ الفاتورة؛ المبلغ المتبقي بعد الاستبدال هو ما يظهر كدين أو يُغطى بالدفع.",
        ],
        effects: [
          "تُنشأ منتجات استبدال، وتُضاف للرصيد المخزوني بحركة استلام استبدال.",
          "تُضاف قيمة الاستبدال كتغطية للفاتورة، لذلك لا تظهر دفعة زائدة عند الطباعة.",
          "تظهر الأصناف المستبدلة سطراً بسطر في الفاتورة المطبوعة وفي كشف العميل.",
        ],
        note: "عدّل الفاتورة أو احذفها قبل بيع القطع المستبدلة، لأن حذف منتج مستبدل مستخدم لاحقاً قد يحذف سجله.",
      },
      {
        id: "internal-sale",
        category: "المبيعات",
        title: "فاتورة بيع داخلي",
        summary: "نقل مخزون بين شركتين ثم بيعه للعميل من شركة الوجهة مع تسوية داخلية بين الشركتين.",
        screens: ["المبيعات", "المشتريات", "المخزون", "القيود", "العملاء"],
        steps: [
          "من «المبيعات» اضغط «البيع الداخلي».",
          "اختر شركة المصدر وشركة الوجهة والعميل وطريقة الدفع الداخلي.",
          "أدخل سعر الشركة المصدر، سعر الوجهة، سعر العميل، والتكلفة لكل صنف.",
          "حدد أي جزء دُفع نقداً وأي جزء من الرصيد تحت الحساب، ثم احفظ.",
        ],
        effects: [
          "يُخصم المخزون من المصدر بحركة خروج داخلي، ويُستلم في الوجهة بحركة دخول داخلي، ثم يُصرف للعميل.",
          "تُنشأ فاتورة مبيعات في شركة الوجهة وملف فاتورة بيع داخلي مرتبط بها.",
          "يُسجَّل دين العميل في الوجهة، وتُنشأ قيود محاسبية للطرفين.",
          "تظهر الفاتورة أيضاً في تبويب البيع الداخلي في المشتريات لمتابعة الطرف المستلم.",
        ],
        note: "لا تستخدم مسار الحذف العادي لحذفها؛ مسار البيع الداخلي وحده هو المسموح له بتعديلها.",
      },
      {
        id: "returns",
        category: "المبيعات",
        title: "المرتجعات",
        summary: "إرجاع كمية من فاتورة مبيعات أو مشتريات مع ضبط المخزون ودين العميل أو المورد.",
        screens: ["المرتجعات", "المخزون", "العملاء", "المشتريات"],
        steps: [
          "افتح «المرتجعات» وأنشئ مرتجعاً واختر نوعه والفاتورة والصنف والكمية.",
          "راجع الحالة: قيد الانتظار، معتمد، مرفوض، أو مكتمل.",
          "الاعتماد هو الذي يطبّق أثر المخزون والدين؛ الرفض يعكس الأثر.",
          "لا يمكن تعديل فاتورة بيع لها مرتجع معتمد إلا بعد حذف المرتجع.",
        ],
        effects: [
          "مرتجع المبيعات يزيد المخزون ويقلل دين العميل، ثم يُحدَّث حالة سداد الفاتورة الأم.",
          "مرتجع المشتريات يخصم المخزون وينشئ تسوية إضافة ويعدّل إجمالي أمر الشراء.",
          "تظهر كل حركة في سجل المخزون وفي كشف الطرف المرتبط.",
        ],
        note: "الانتقالات المسموحة: انتظار ← معتمد أو مرفوض، ومعتمد ← مكتمل أو مرفوض. أي انتقال آخر مرفوض.",
      },
      {
        id: "customer-payments",
        category: "العملاء",
        title: "سداد العميل والرصيد تحت الحساب",
        summary: "تسجيل تحصيل على فاتورة أو إضافة رصيد تحت الحساب يُستهلك في الفواتير التالية.",
        screens: ["العملاء", "المبيعات", "الخزينة", "كشف الحساب"],
        steps: [
          "من العميل افتح «سداد» وسجّل المبلغ والتاريخ والملاحظة.",
          "الدفع المرتبط بفاتورة يُطبَّق عليها أولاً، وإلا يُوزَّع على أقدم الفواتير غير المسددة.",
          "أي زيادة عن المتبقي تُخزَّن كرصيد تحت الحساب وتظهر بالسالب في رصيد العميل.",
          "الدفعات التي أنشأتها الفاتورة تلقائياً مقفلة ولا يمكن تعديلها يدوياً.",
        ],
        effects: [
          "ينخفض دين العميل، وتُحدَّث حالة السداد للفواتير المؤثرة.",
          "يظهر السداد في كشف العميل وفي الخزينة إن كان مرتبطاً بإذن.",
          "تعديل دفعة مقفلة ممنوع لأنها ستعيد توزيع المبالغ على فواتير أخرى.",
        ],
      },
      {
        id: "purchases",
        category: "المشتريات",
        title: "أمر شراء واستلام المخزون",
        summary: "إنشاء طلب مورد، ثم استلامه فعلياً وتحويله إلى مخزون وحركة مالية.",
        screens: ["المشتريات", "الموردون", "المخزون", "التسويات"],
        steps: [
          "من «المشتريات» أنشئ أمر شراء واختر المورد والشركة والأصناف.",
          "احفظه كمسودة أو مؤكد. الاستلام الفعلي يتم بتغيير الحالة إلى مستلم.",
          "عند الاستلام تُضاف الكميات للمستودع الرئيسي للشركة.",
          "تُنشأ تسوية إضافة للمورد، وتُحدَّث أرقام الاستلام والفواتير.",
        ],
        effects: [
          "المخزون يزيد بحركة PURCHASE_IN.",
          "دين المورد أو التسوية يظهر في كشف المورد والتقارير.",
          "أوامر الشراء والمنتجات تُحدَّث في قائمة المشتريات فوراً.",
        ],
        note: "لا يمكن استلام كمية تجعل المخزون سالباً في عمليات المرتجع المرتبطة بالشراء.",
      },
      {
        id: "inventory",
        category: "المخزون",
        title: "المخزون والمستودعات",
        summary: "كل حركة مخزون لها سبب ومرجع، وتُحسب من الرصيد الحالي لا من أرقام يدوية.",
        screens: ["المخزون", "المستودعات", "المنتجات", "إعدادات المخزون"],
        steps: [
          "راجع الأرصدة من «المخزون» واختر المستودع والصنف.",
          "اضبط سياسة الرصيد السالب من «إعدادات المخزون» فقط عند الحاجة.",
          "كل بيع أو استلام أو مرتجع أو تحويل داخلي ينشئ حركة مرجعها رقم العملية.",
          "استخدم «أرصدة مخزون سالبة» لاكتشاف الأصناف التي تحتاج متابعة.",
        ],
        effects: [
          "الرصيد يتغير فور حفظ العملية ولا يمكن تعديله يدوياً خارج السيستم.",
          "السماح بالرصيد السالب يُسجَّل مع اسم الصنف والرصيد الناتج في التنبيهات.",
        ],
      },
      {
        id: "treasury",
        category: "المالية",
        title: "الخزينة والإذنات",
        summary: "كل سداد أو تحصيل يمر بسجل خزينة الشركة ويولّد إذن مالي.",
        screens: ["الخزينة", "العملاء", "الموردون", "المصروفات"],
        steps: [
          "افتح «الخزينة» واختر الشركة ونوع الإذن قبض أو صرف.",
          "أدخل المبلغ والطرف والتاريخ والملاحظة، ثم احفظ.",
          "رقم الإذن يُولَّد داخل عملية واحدة لمنع التكرار تحت الضغط.",
          "راجع الرصيد الحالي قبل الإذن؛ التنبيه يظهر لو كان الرصيد غير كافٍ.",
        ],
        effects: [
          "يُنشأ قيد خزينة ويُحدَّث رصيد الحساب المرتبط.",
          "يظهر الإذن في كشف الخزينة وفي تقرير الموقف النقدي.",
          "أخطاء الحسابات غير الموجودة تظهر رسالة واضحة بدل خطأ 500.",
        ],
      },
      {
        id: "expenses",
        category: "المالية",
        title: "المصروفات والتسويات",
        summary: "تسجيل المصروفات اليومية والتسويات مع الموردين والمستثمرين.",
        screens: ["المصروفات", "التسويات", "الموردون", "المستثمرون"],
        steps: [
          "من «المصروفات» سجّل المصروف والشركة والتصنيف والمبلغ.",
          "من «التسويات» سجّل إضافة أو خصم للطرف المرتبط.",
          "اختر الحالة المالية وتأكد من وجود الحساب في دليل الحسابات قبل الاعتماد.",
          "راجع الأثر في تقرير المصروفات أو كشف الطرف.",
        ],
        effects: [
          "ينخفض رصيد الخزينة أو الحساب ويظهر القيد في التقارير المالية.",
          "التسويات تعدّل رصيد المورد أو المستثمر وتظهر في كشفه.",
        ],
      },
      {
        id: "service",
        category: "الصيانة",
        title: "طلب خدمة والورشة",
        summary: "من طلب الصيانة حتى اختبار الجهاز وتسليمه للعميل.",
        screens: ["طلبات الخدمة", "الورشة", "اختبارات العملاء", "المهندسون"],
        steps: [
          "أنشئ طلب خدمة واربطه بالعميل والجهاز والمهندس.",
          "تابع الحالة من الورشة وسجّل القطع المستخدمة من المخزون إن وُجدت.",
          "بعد الإصلاح نفّذ اختبار الجهاز وسجّل النتيجة.",
          "أغلق الطلب بعد اعتماد النتيجة؛ تظهر الإشعارات للجهات المرتبطة.",
        ],
        effects: [
          "تُستهلك قطع الغيار من المخزون عند استخدامها.",
          "يظهر أداء المهندس وحالة الطلب في تقارير الصيانة.",
        ],
      },
      {
        id: "hr",
        category: "الموارد البشرية",
        title: "الموظفون والرواتب والسلف",
        summary: "إدارة بيانات الموظف والحضور والإجازات ثم الرواتب والسلف والأقساط.",
        screens: ["الموارد البشرية", "الرواتب", "المصروفات"],
        steps: [
          "أضف الموظف واربطه بالقسم والشركة والمسمى الوظيفي.",
          "سجّل الحضور والإجازات وطلبات الموظفين من الوحدة الخاصة بهم.",
          "من الرواتب جهّد المسير واعتمده؛ تظهر البنود في مسير الرواتب.",
          "سجّل السلفة أو القسط واربطها بالموظف حتى تظهر في الدليل المحاسبي.",
        ],
        effects: [
          "تُحتسب الرواتب والخصومات على أساس الحضور والإجازات المعتمدة.",
          "السلف والأقساط تظهر في كشف الموظف وفي تقارير المرتبات.",
        ],
      },
      {
        id: "reports",
        category: "التقارير",
        title: "التقارير",
        summary: "كل تقرير يقرأ من السجلات الفعلية؛ لا توجد أرقام يدوية منفصلة.",
        screens: ["التقارير", "لوحة التحكم"],
        steps: [
          "افتح «التقارير» واختر التقرير المطلوب من القائمة.",
          "صفِّ بالشركة والفترة حسب الحاجة.",
          "ربط الفواتير والمرتجعات والدفعات يضمن أن الأرقام متطابقة مع كشوف الأطراف.",
        ],
        effects: [
          "التقارير تعرض أثر العمليات المحفوظة فقط.",
          "أي تعديل على فاتورة أو مرتجع أو دفعة ينعكس في التقرير التالي مباشرة.",
        ],
      },
      {
        id: "settings",
        category: "الإدارة",
        title: "الشركات والمستخدمون والصلاحيات",
        summary: "إعداد الهيكل التنظيمي ومن يسمح له بكل شاشة وإجراء.",
        screens: ["الشركات", "المستخدمون", "الأدوار والصلاحيات", "الإعدادات"],
        steps: [
          "أنشئ الشركة واضبط بياناتها وحساباتها في دليل الحسابات.",
          "أنشئ المستخدم واربطه بالشركة والدور الصحيح.",
          "راجع الأدوار والصلاحيات؛ الصلاحية تُقرأ من الدور وليس من اسم المستخدم.",
          "استخدم «بلاغات الأخطاء» لمتابعة أي فشل غير متوقع.",
        ],
        effects: [
          "الصلاحية تتحكم في ظهور الشاشات والأزرار وفي ما يستطيع المستخدم تنفيذه عبر API.",
          "تغيير الدور يسري فوراً على الجلسة التالية.",
        ],
      },
    ],
  },
  en: {
    title: "Guides",
    subtitle: "A practical guide for every system action: where to start, where it appears, and what it changes.",
    search: "Search an action (sales, trade-in, internal sale, return, treasury...)",
    count: "Guide count",
    screensLabel: "Where to do it",
    stepsLabel: "How to do it",
    effectsLabel: "Where it is recorded and what changes",
    noteLabel: "Important note",
    empty: "No match found. Try another word.",
    sections: [
      {
        id: "regular-sale",
        category: "Sales",
        title: "Regular sales order",
        summary: "A customer invoice issued from company stock, for cash, credit, or installments.",
        screens: ["Sales", "Customers", "Inventory", "Reports"],
        steps: [
          "Open Sales and click New sales order.",
          "Choose company, customer, invoice type, payment method, and date.",
          "Add lines, quantities, and prices. Discount is fixed or percentage; tax is calculated after discount.",
          "Customer under-account credit is consumed first, before cash or debt.",
          "Save. If stock is short you get a warning and can continue only after confirming negative stock.",
        ],
        effects: [
          "Stock is deducted from the company main warehouse and a sale movement is written.",
          "Customer debt is updated: unpaid amount becomes debt, under-account credit is consumed and logged.",
          "The invoice appears in the customer statement, sales list, and printed invoice.",
          "Related notifications are sent.",
        ],
        note: "Edit and delete are blocked once the invoice has an approved return.",
      },
      {
        id: "trade-in-sale",
        category: "Sales",
        title: "Trade-in invoice",
        summary: "Selling a new item while accepting an old item from the customer as trade-in value.",
        screens: ["Sales", "Trade-in products", "Inventory", "Customer statement"],
        steps: [
          "In Sales click Add trade-in invoice.",
          "Enter sold lines as usual, then add every returned item with quantity and value.",
          "Trade-in value is applied before under-account credit and before cash.",
          "Save. The remaining amount is either debt or covered by payment.",
        ],
        effects: [
          "Trade-in products are created and added to stock with a receipt movement.",
          "Trade-in value covers the invoice, so the printed due amount is not overstated.",
          "Returned items appear line-by-line on the printed invoice and customer statement.",
        ],
        note: "Edit or delete the invoice before selling any returned product, otherwise deleting the product can remove its later history.",
      },
      {
        id: "internal-sale",
        category: "Sales",
        title: "Internal (intercompany) sale",
        summary: "Move stock between two companies, then sell it to the customer from the destination company.",
        screens: ["Sales", "Purchases", "Inventory", "Journal entries", "Customers"],
        steps: [
          "In Sales click Internal sale.",
          "Choose source company, destination company, customer, and internal payment method.",
          "Enter source price, destination price, customer price, and cost for each item.",
          "Specify cash and under-account portions, then save.",
        ],
        effects: [
          "Stock leaves the source with an internal-out movement, enters the destination with internal-in, then leaves to the customer.",
          "A sales order is created in the destination company with a linked internal invoice record.",
          "Customer debt is posted in the destination and journal entries are created for both companies.",
          "The invoice also appears in the internal-sale tab of Purchases.",
        ],
        note: "Do not delete it through the generic sales route; use only the dedicated internal-sale flow.",
      },
      {
        id: "returns",
        category: "Sales",
        title: "Returns",
        summary: "Return quantities from a sales or purchase invoice with stock and debt adjustments.",
        screens: ["Returns", "Inventory", "Customers", "Purchases"],
        steps: [
          "Open Returns and create a return; choose type, invoice, item, and quantity.",
          "Review status: pending, approved, rejected, or completed.",
          "Approval applies stock and debt effects; rejection reverses them.",
          "A sales invoice with an approved return cannot be edited until the return is deleted.",
        ],
        effects: [
          "Sales returns increase stock and reduce customer debt, then refresh the parent invoice payment status.",
          "Purchase returns reduce stock, create an addition settlement, and adjust the purchase order total.",
          "Every effect appears in the stock log and the related party statement.",
        ],
        note: "Allowed transitions: pending → approved/rejected, approved → completed/rejected. Anything else is rejected.",
      },
      {
        id: "customer-payments",
        category: "Customers",
        title: "Customer payment and under-account credit",
        summary: "Record a payment on an invoice or add credit that will be consumed by later invoices.",
        screens: ["Customers", "Sales", "Treasury", "Statement"],
        steps: [
          "Open the customer and click Payment; enter amount, date, and notes.",
          "Payments linked to an invoice are applied to it first; otherwise they are spread FIFO over oldest unpaid invoices.",
          "Any excess becomes under-account credit and appears as a negative customer balance.",
          "Payments generated by an invoice are locked and cannot be edited manually.",
        ],
        effects: [
          "Customer debt falls and affected invoice payment statuses are recalculated.",
          "The payment appears in the customer statement and in treasury when linked to a voucher.",
          "Editing a locked payment is blocked to avoid redistributing money to other invoices.",
        ],
      },
      {
        id: "purchases",
        category: "Purchases",
        title: "Purchase order and stock receipt",
        summary: "Create a supplier order, receive it, and turn it into stock and a financial settlement.",
        screens: ["Purchases", "Suppliers", "Inventory", "Settlements"],
        steps: [
          "In Purchases create a purchase order with supplier, company, and items.",
          "Save as draft or confirmed. Physical receipt happens when status becomes received.",
          "On receipt, quantities are added to the company main warehouse.",
          "An ADDITION settlement is created for the supplier and receipt numbers are updated.",
        ],
        effects: [
          "Stock increases with a PURCHASE_IN movement.",
          "Supplier debt or settlement appears in the supplier statement and reports.",
          "Purchase orders and products refresh immediately in the purchases list.",
        ],
        note: "Purchase-return effects cannot drive stock negative.",
      },
      {
        id: "inventory",
        category: "Inventory",
        title: "Inventory and warehouses",
        summary: "Every stock movement has a reason and a source document; balances come from recorded movements.",
        screens: ["Inventory", "Warehouses", "Products", "Inventory settings"],
        steps: [
          "Review balances in Inventory and filter by warehouse and product.",
          "Change negative-stock policy only in Inventory settings when required.",
          "Every sale, receipt, return, or internal transfer writes a movement referencing its document.",
          "Use the Negative stock report to follow up problem items.",
        ],
        effects: [
          "Balances change as soon as the document is saved and are not edited manually.",
          "Negative-stock approval is recorded with the product name and resulting balance in alerts.",
        ],
      },
      {
        id: "treasury",
        category: "Finance",
        title: "Treasury and vouchers",
        summary: "Every collection or payment passes through the company treasury and generates a voucher.",
        screens: ["Treasury", "Customers", "Suppliers", "Expenses"],
        steps: [
          "Open Treasury and choose company and voucher type, receipt or payment.",
          "Enter amount, party, date, and notes, then save.",
          "Voucher numbers are generated inside one transaction to avoid duplicates under load.",
          "Check the current balance first; a warning appears if it is insufficient.",
        ],
        effects: [
          "A treasury voucher is written and the linked account balance is updated.",
          "The voucher appears in the treasury log and cash-position report.",
          "Missing chart-of-accounts entries return a clear message instead of a 500 error.",
        ],
      },
      {
        id: "expenses",
        category: "Finance",
        title: "Expenses and settlements",
        summary: "Record daily expenses and supplier or investor settlements.",
        screens: ["Expenses", "Settlements", "Suppliers", "Investors"],
        steps: [
          "In Expenses record expense, company, category, and amount.",
          "In Settlements record additions or deductions for the related party.",
          "Choose the financial status and confirm the account exists before approval.",
          "Review the effect in the expense report or the party statement.",
        ],
        effects: [
          "Treasury/account balance falls and the entry appears in finance reports.",
          "Settlements change supplier or investor balances and appear in their statements.",
        ],
      },
      {
        id: "service",
        category: "Maintenance",
        title: "Service requests and workshop",
        summary: "From a service request to machine testing and handover to the customer.",
        screens: ["Service requests", "Workshop", "Customer tests", "Engineers"],
        steps: [
          "Create a service request linked to customer, machine, and engineer.",
          "Follow status in the workshop and record spare parts used from stock if any.",
          "After repair, run and record the customer machine test.",
          "Close the request after approval; related parties are notified.",
        ],
        effects: [
          "Spare parts are deducted from stock when used.",
          "Engineer performance and request status appear in maintenance reports.",
        ],
      },
      {
        id: "hr",
        category: "HR",
        title: "Employees, payroll, and advances",
        summary: "Manage employee data, attendance, leave, then payroll, advances, and installments.",
        screens: ["HR", "Payroll", "Expenses"],
        steps: [
          "Add an employee and link department, company, and job title.",
          "Record attendance, leave, and employee self-service requests.",
          "In Payroll build and approve the payroll run.",
          "Record advances or installments linked to the employee so they appear in the HR guide.",
        ],
        effects: [
          "Payroll is calculated from approved attendance and leave.",
          "Advances and installments appear in the employee statement and payroll reports.",
        ],
      },
      {
        id: "reports",
        category: "Reports",
        title: "Reports",
        summary: "Every report reads real records; there are no separate manual figures.",
        screens: ["Reports", "Dashboard"],
        steps: [
          "Open Reports and pick the required report from the list.",
          "Filter by company and period as needed.",
          "Linked invoices, returns, and payments keep figures aligned with party statements.",
        ],
        effects: [
          "Reports show only saved operations.",
          "Any edit to an invoice, return, or payment is reflected in the next report run.",
        ],
      },
      {
        id: "settings",
        category: "Administration",
        title: "Companies, users, and permissions",
        summary: "Set up the organization and decide who can see and do what.",
        screens: ["Companies", "Users", "Roles and permissions", "Settings"],
        steps: [
          "Create a company and set its data and chart-of-accounts entries.",
          "Create a user and link the correct company and role.",
          "Review roles and permissions; access comes from the role, not the username.",
          "Use Error reports to follow up unexpected failures.",
        ],
        effects: [
          "Permissions control visible screens and buttons and what the user can execute through the API.",
          "A role change applies on the next session.",
        ],
      },
    ],
  },
};
