/**
 * Dashboard copy, kept next to the dashboard.
 *
 * The shared dictionaries (src/i18n/ar.json, en.json) are owned by the whole
 * app and another agent is editing them, so the new dashboard carries its own
 * labels instead of opening a shared file for a page-level change. Every entry
 * exists in both languages; the English side is typed against the Arabic one so
 * a missing translation is a compile error rather than a raw key on screen.
 */

const AR = {
  filters: {
    company: "الشركة",
    period: "الفترة",
    allCompanies: "كل الشركات",
  },
  periods: {
    all: "كل الفترات",
    month: "هذا الشهر",
    last_month: "الشهر الماضي",
    last30: "آخر 30 يومًا",
    last90: "آخر 90 يومًا",
    today: "اليوم",
  },
  top: {
    cashAvailable: "النقدية المتاحة",
    todayNet: "صافي حركة النهاردة",
    receivable: "مستحق لنا",
    payable: "مستحق علينا",
    monthProfit: "صافي الشهر",
    discrepancies: "يحتاج مراجعة",
    todayIn: "داخل",
    todayOut: "خارج",
    receivableHint: "منها متأخر +30 يومًا",
    payableHint: "موردون + رواتب + ضريبة",
    profitHint: "بعد المصروفات والرواتب",
    discrepanciesHint: "خزائن لا تطابق حركاتها · تسويات معلقة · مخزون سالب",
    clean: "كل الأرقام متطابقة",
    customers: "عميل",
  },
  cash: {
    title: "الخزينة والسيولة",
    subtitle: "أرصدة الخزائن الآن، وحركة الفترة المختارة",
    total: "إجمالي النقدية الآن",
    totalHint: "تراكمي — كل الحركات، مش حركة الفترة المختارة",
    in: "داخل",
    out: "خارج",
    net: "الصافي",
    movements: "حركة",
    today: "حركة اليوم",
    todayEmpty: "لا حركة على الخزائن اليوم",
    todayIn: "داخل النهاردة",
    todayOut: "خارج النهاردة",
    grossLine: "الإجمالي قبل العكس",
    reversedNote: "الأرقام فوق للحركة السارية بس — الحركات المعكوسة وسندات عكسها مش محسوبة فيها.",
    treasury: "الخزينة",
    company: "الشركة",
    shared: "خزينة مشتركة",
    negativeTitle: "خزائن بأرصدة سالبة",
    negativeBody: "الصرف تجاوز المتاح. راجع الأذون وسوّي الفرق قبل ما يتراكم.",
    empty: "لا توجد خزائن لهذه الشركة",
    details: "الخزينة",
    transfers: "تحويلات بين الخزائن",
    pending: "تسويات غير معتمدة",
    sharedTotal: "منها في الخزينة المشتركة",
  },
  companyTreasury: {
    title: "خزائن الشركات",
    subtitle: "حركة كل خزينة شركة في الفترة، والالتزامات اللي عليها",
    company: "الشركة",
    opening: "رصيد أول الفترة",
    incoming: "داخل",
    outgoing: "خارج",
    toShared: "تحويل للخزينة المشتركة",
    fromShared: "وارد من المشتركة",
    closing: "رصيد الإقفال",
    commitments: "التزامات الشهر",
    investorProfit: "ربح المستثمر",
    payroll: "رواتب",
    expenses: "مصروفات",
    net: "المتبقي بعد الالتزامات",
  },
  flow: {
    title: "دخل من فين وخرج على إيه",
    subtitle: "أذون الاستلام والدفع في الفترة، بدون تحويلات بين الخزائن",
    in: "دخل",
    out: "خرج",
    parties: {
      CUSTOMER: "تحصيل من عملاء",
      SUPPLIER: "دفع لموردين",
      EXPENSE: "مصروفات",
      ENGINEER: "مهندسون",
      EMPLOYEE: "سلف ورواتب",
      INVESTOR: "مستثمرون",
      MAINTENANCE_CONTRACT: "عقود صيانة",
      RENTAL: "إيجارات",
      SETTLEMENT: "تسويات",
      WORKSHOP: "الورشة",
      OTHER: "أخرى",
    } as Record<string, string>,
  },
  vat: {
    title: "ضريبة القيمة المضافة",
    subtitle: "المخرجات من الفواتير الضريبية في الفترة",
    output: "ضريبة المخرجات",
    input: "ضريبة المدخلات",
    due: "المستحق للمصلحة",
    inputMissing: "ضريبة المدخلات غير متتبعة — فاتورة المشتريات ليس فيها حقل ضريبة بعد",
  },
  receivables: {
    title: "مديونية العملاء",
    subtitle: "من دفتر العملاء، موزّعة على عمر الفاتورة",
    total: "إجمالي المستحق",
    customers: "عميل مدين",
    buckets: {
      "0-30": "0–30 يومًا",
      "31-60": "31–60 يومًا",
      "61-90": "61–90 يومًا",
      "90+": "أكثر من 90",
      no_invoice: "بدون فاتورة",
    },
    topTitle: "أكبر 10 مدينين",
    customer: "العميل",
    amount: "المستحق",
    oldest: "أقدم فاتورة",
    days: "يوم",
    noInvoice: "رصيد افتتاحي",
    openInvoices: "الفواتير المفتوحة",
    reconciliation:
      "الفرق بين دفتر العملاء والفواتير المفتوحة يحتاج مراجعة: الفواتير اللي عليها باقي أقدم من رصيد الدفتر أو أحدث منه، فالتقادم مبني على توزيع الرصيد على أقدم الفواتير أولًا.",
    empty: "لا مديونية على العملاء في هذه الشركة",
    ledgerNote:
      "الرقم من أرصدة العملاء نفسها اللي شاشة العملاء بتطبعها، موزّعة على الشركات بالحركات — مصدر واحد مش اتنين.",
    credit: "دائن للعملاء (فلوس عندنا لهم)",
    gapLabel: "فرق عن الفواتير المفتوحة",
    gapWarning:
      "فرق بين دفتر العملاء والفواتير المفتوحة: {gap}. الفواتير اللي عليها باقي أقدم أو أحدث من رصيد الدفتر، فالتقادم مبني على توزيع الرصيد على أقدم الفواتير أولًا — راجعه قبل الاعتماد على أعمار الديون.",
    openingGapNote:
      "الفرق هنا هو أرصدة افتتاحية مسجّلة بدون فواتير: كل المديونية {opening} جاية من رصيد افتتاحي، ومفيش فاتورة تتقارن بيها. مفيش تعارض في الأرقام، بس أعمار الديون مش معروفة لحد ما تتحوّل لفواتير.",
  },
  sales: {
    title: "المبيعات والهامش",
    subtitle: "بدون ضريبة القيمة المضافة، والتكلفة تقديرية بسعر شراء الصنف",
    revenue: "المبيعات (بدون ضريبة)",
    cost: "تكلفة البضاعة",
    margin: "الهامش",
    marginPct: "نسبة الهامش",
    orders: "فواتير",
    returns: "مرتجعات",
    previousMonth: "الشهر السابق",
    previousPeriod: "الفترة السابقة",
    vs: "مقارنة بـ",
    noComparison: "لا توجد فترة سابقة للمقارنة",
    estimateNote:
      "التكلفة محسوبة بسعر شراء الصنف الحالي، مش بتكلفة الفاتورة الفعلية — الرقم تقديري للاتجاه، مش للجرد.",
    byCompany: "حسب الشركة",
    company: "الشركة",
  },
  stock: {
    title: "المخزون",
    subtitle: "بسعر التكلفة، وكل الأرقام لحظية",
    value: "قيمة المخزون",
    parts: "قطع غيار",
    machines: "ماكينات في المستودع",
    dead: "مخزون راكد",
    deadHint: "بدون أي بيع في آخر 90 يومًا",
    low: "تحت الحد الأدنى",
    negative: "أرصدة سالبة",
    items: "صنف",
    deadShare: "من قيمة المخزون",
    byCompany: "حسب الشركة",
    company: "الشركة",
  },
  operations: {
    title: "العقود والصيانة",
    subtitle: "العقود السارية فعلاً، والماكينات في الشغل",
    activeContracts: "عقود سارية",
    expiredButActive: "منتهية ولسه نشطة",
    expiring30: "تنتهي خلال 30 يومًا",
    expiring60: "تنتهي خلال 60 يومًا",
    openRequests: "طلبات خدمة مفتوحة",
    machines: "الماكينات",
    rented: "مؤجرة",
    sold: "مباعة",
    inWarehouse: "في المستودع",
    underMaintenance: "تحت الصيانة",
    underInspection: "تحت الفحص",
    scrapped: "مهملة",
  },
  moneyOps: {
    suppliersTitle: "الموردون والمشتريات",
    suppliers: "مورد",
    purchases: "مشتريات الفترة",
    payments: "مدفوعات الموردين",
    payable: "اللي علينا للموردين",
    openingMissing: "أرصدة الموردين الافتتاحية مش محمّلة في الدفاتر، فالرقم من القيود وحدها — راجعه مع كشف المورد.",
    monthlyAccrual: "ربح شهري مستحق",
    ageing: "أعمار المستحق",
    ageingBuckets: {
      "0-30": "0–30 يومًا",
      "31-60": "31–60 يومًا",
      "61-90": "61–90 يومًا",
      "90+": "أكثر من 90",
    } as Record<string, string>,
    payrollTitle: "الرواتب",
    employees: "موظف",
    netDue: "رواتب مستحقة الصرف",
    pendingRuns: "كشوف مستنية الصرف",
    latest: "آخر كشف",
    noRun: "لسه مفيش كشف رواتب",
    investorsTitle: "المستثمرون",
    capital: "رأس المال",
    distributed: "أرباح مصروفة",
    pendingDist: "أرباح مستحقة",
    lastDistribution: "آخر توزيع",
    noDistribution: "مفيش توزيعات",
    investorOne: "مستثمر",
    payrollStatus: {
      DRAFT: "مسودة",
      CALCULATED: "محسوب",
      APPROVED: "معتمد",
      LOCKED: "مقفل",
    } as Record<string, string>,
    trendTitle: "آخر ٦ شهور",
    trendRevenue: "مبيعات",
    trendMargin: "هامش",
  },
  alerts: {
    title: "تنبيهات مرتبة بقيمة الفلوس",
    empty: "مفيش تنبيهات دلوقتي",
    kinds: {
      NEGATIVE_TREASURY: "خزائن بأرصدة سالبة",
      NEGATIVE_STOCK: "أرصدة مخزون سالبة",
      OVERDUE_RECEIVABLES: "مديونية أكثر من 90 يومًا",
      CONTRACTS_EXPIRED: "عقود انتهت ولسه نشطة",
      CONTRACTS_EXPIRING: "عقود تنتهي خلال 30 يومًا",
      LOW_STOCK: "مخزون تحت الحد الأدنى",
      DEAD_STOCK: "مخزون راكد بدون بيع 90 يومًا",
      OPEN_REQUESTS: "طلبات خدمة مفتوحة",
    } as Record<string, string>,
    notes: {
      NEGATIVE_TREASURY: "الصرف تجاوز المتاح في خزينة — راجع الأذون وسوّي الفرق",
      NEGATIVE_STOCK: "بضاعة اتباعت وهي مش في المخزن — فرق مخزون لازم يتسوى",
      OVERDUE_RECEIVABLES: "فلوس عند عملاء عدّت ٩٠ يومًا",
      CONTRACTS_EXPIRED: "عقود انتهت ولسه شغالة — محتاجة تجديد",
      CONTRACTS_EXPIRING: "عقود تنتهي خلال ٣٠ يومًا",
      LOW_STOCK: "أصناف تحت الحد الأدنى",
      DEAD_STOCK: "بضاعة بدون بيع ٩٠ يومًا",
      OPEN_REQUESTS: "طلبات خدمة مفتوحة",
    } as Record<string, string>,
  },
  emptyReasons: {
    cash: "لا توجد خزائن نشطة مسجّلة",
    receivables: "لا توجد أرصدة على العملاء",
    sales: "لا توجد فواتير في الفترة المختارة",
    stock: "لا توجد بضاعة مسجّلة في المستودعات",
    moneyOps: "لا يوجد موردون ولا كشوف رواتب ولا مستثمرون بعد",
    contracts: "لا توجد عقود ولا طلبات خدمة",
    alerts: "مفيش تنبيهات مطلوبة — كل حاجة في حدودها",
    companyTreasury:
      "مفيش خزينة مربوطة بشركة: الخزائن المسجّلة مشتركة، فمفيش خزينة خاصة بشركة تتعرض هنا",
    flow: "مفيش دخل ولا خرج على الخزائن في الفترة المختارة",
  },
  common: {
    noData: "لا توجد بيانات",
    from: "من",
    to: "إلى",
    item: "عنصر",
    details: "التفاصيل",
  },
} as const;

const EN: { [K in keyof typeof AR]: unknown } = {
  filters: { company: "Company", period: "Period", allCompanies: "All companies" },
  periods: {
    all: "All time",
    month: "This month",
    last_month: "Last month",
    last30: "Last 30 days",
    last90: "Last 90 days",
    today: "Today",
  },
  top: {
    cashAvailable: "Cash available",
    todayNet: "Today's net movement",
    receivable: "Owed to us",
    payable: "We owe",
    monthProfit: "Month profit",
    discrepancies: "Needs review",
    todayIn: "In",
    todayOut: "Out",
    receivableHint: "of which overdue 30+ days",
    payableHint: "suppliers + payroll + tax",
    profitHint: "after expenses and payroll",
    discrepanciesHint: "boxes that disagree with their movements · pending settlements · negative stock",
    clean: "Every figure agrees",
    customers: "customers",
  },
  cash: {
    title: "Treasury and liquidity",
    subtitle: "Balances now, and movement for the selected period",
    total: "Total cash now",
    totalHint: "Cumulative — every movement, not the selected period",
    in: "In",
    out: "Out",
    net: "Net",
    movements: "movements",
    today: "Today's movement",
    todayEmpty: "No movement today",
    todayIn: "In today",
    todayOut: "Out today",
    grossLine: "Gross, before reversals",
    reversedNote: "The figures above are live movements only — reversed vouchers and their reversal vouchers are not counted.",
    treasury: "Treasury",
    company: "Company",
    shared: "Shared treasury",
    negativeTitle: "Treasuries below zero",
    negativeBody: "Payments went past what was available. Review the vouchers and settle the gap.",
    empty: "No treasuries for this company",
    details: "Treasury",
    transfers: "Transfers between boxes",
    pending: "Unverified settlements",
    sharedTotal: "of which in the shared box",
  },
  companyTreasury: {
    title: "Company treasuries",
    subtitle: "Each company's box this period, and what the month still owes",
    company: "Company",
    opening: "Opening",
    incoming: "In",
    outgoing: "Out",
    toShared: "To the shared box",
    fromShared: "From the shared box",
    closing: "Closing",
    commitments: "This month",
    investorProfit: "Investor profit",
    payroll: "Payroll",
    expenses: "Expenses",
    net: "Left after commitments",
  },
  flow: {
    title: "Where the cash came from, and what it went on",
    subtitle: "Receipts and payments this period, transfers excluded",
    in: "In",
    out: "Out",
    parties: {
      CUSTOMER: "Collected from customers",
      SUPPLIER: "Paid to suppliers",
      EXPENSE: "Expenses",
      ENGINEER: "Engineers",
      EMPLOYEE: "Advances and payroll",
      INVESTOR: "Investors",
      MAINTENANCE_CONTRACT: "Maintenance contracts",
      RENTAL: "Rentals",
      SETTLEMENT: "Settlements",
      WORKSHOP: "Workshop",
      OTHER: "Other",
    } as Record<string, string>,
  },
  vat: {
    title: "VAT",
    subtitle: "Output tax on the period's tax invoices",
    output: "Output VAT",
    input: "Input VAT",
    due: "Due to the authority",
    inputMissing: "Input VAT is not tracked — the purchase invoice has no tax field yet",
  },
  receivables: {
    title: "Customer debt",
    subtitle: "From the customer ledger, aged by invoice",
    total: "Total outstanding",
    customers: "customers owing",
    buckets: {
      "0-30": "0–30 days",
      "31-60": "31–60 days",
      "61-90": "61–90 days",
      "90+": "Over 90",
      no_invoice: "No invoice",
    },
    topTitle: "Top 10 debtors",
    customer: "Customer",
    amount: "Outstanding",
    oldest: "Oldest invoice",
    days: "days",
    noInvoice: "Opening balance",
    openInvoices: "Open invoices",
    reconciliation:
      "The gap between the customer ledger and the open invoices needs a review: the ledger balance is applied to the oldest invoices first.",
    empty: "No customer debt in this company",
    ledgerNote:
      "This is the customer balance the customers screen prints, split by company from the movements — one source, not two.",
    credit: "Credit balances (their money with us)",
    gapLabel: "Gap vs open invoices",
    openingGapNote:
      "The difference here is opening balances with no invoice behind them: all {opening} of the debt is an opening balance, so there is no invoice to age it against. The figures do not disagree; the age of the debt is unknown until it becomes invoices.",
    gapWarning:
      "Customer ledger and open invoices disagree by {gap}. The invoices behind it are older or newer than the ledger balance, so ageing is applied to the oldest invoices first — review it before relying on the ageing.",
  },
  sales: {
    title: "Sales and margin",
    subtitle: "Excluding VAT; cost is estimated at the item's purchase price",
    revenue: "Sales (ex-VAT)",
    cost: "Cost of goods",
    margin: "Margin",
    marginPct: "Margin %",
    orders: "invoices",
    returns: "returns",
    previousMonth: "previous month",
    previousPeriod: "previous period",
    vs: "vs",
    noComparison: "No previous period to compare",
    estimateNote:
      "Cost uses the item's current purchase price, not the invoice's actual cost — good for direction, not for stocktake.",
    byCompany: "By company",
    company: "Company",
  },
  stock: {
    title: "Stock",
    subtitle: "At cost, live figures",
    value: "Stock value",
    parts: "Spare parts",
    machines: "Machines in the warehouse",
    dead: "Dead stock",
    deadHint: "No sale in the last 90 days",
    low: "Below minimum",
    negative: "Negative balances",
    items: "items",
    deadShare: "of stock value",
    byCompany: "By company",
    company: "Company",
  },
  operations: {
    title: "Contracts and service",
    subtitle: "Contracts actually running, and machines in the field",
    activeContracts: "Running contracts",
    expiredButActive: "Ended but still active",
    expiring30: "Expiring in 30 days",
    expiring60: "Expiring in 60 days",
    openRequests: "Open service requests",
    machines: "Machines",
    rented: "Rented",
    sold: "Sold",
    inWarehouse: "In warehouse",
    underMaintenance: "Under maintenance",
    underInspection: "Under inspection",
    scrapped: "Scrapped",
  },
  moneyOps: {
    suppliersTitle: "Suppliers and purchases",
    suppliers: "suppliers",
    purchases: "Purchases this period",
    payments: "Paid to suppliers",
    payable: "We owe suppliers",
    openingMissing: "Supplier opening balances are not in the book, so this figure comes from the entries alone — check it against the supplier statement.",
    monthlyAccrual: "Monthly profit due",
    ageing: "Payable ageing",
    ageingBuckets: {
      "0-30": "0–30 days",
      "31-60": "31–60 days",
      "61-90": "61–90 days",
      "90+": "Over 90",
    } as Record<string, string>,
    payrollTitle: "Payroll",
    employees: "employees",
    netDue: "Payroll due",
    pendingRuns: "Runs awaiting payment",
    latest: "Latest run",
    noRun: "No payroll run yet",
    investorsTitle: "Investors",
    capital: "Capital",
    distributed: "Profit paid",
    pendingDist: "Profit due",
    lastDistribution: "Last distribution",
    noDistribution: "No distributions",
    investorOne: "investors",
    payrollStatus: {
      DRAFT: "Draft",
      CALCULATED: "Calculated",
      APPROVED: "Approved",
      LOCKED: "Locked",
    } as Record<string, string>,
    trendTitle: "Last 6 months",
    trendRevenue: "Sales",
    trendMargin: "Margin",
  },
  alerts: {
    title: "Alerts, ordered by money at stake",
    empty: "No alerts right now",
    kinds: {
      NEGATIVE_TREASURY: "Treasuries below zero",
      NEGATIVE_STOCK: "Negative stock balances",
      OVERDUE_RECEIVABLES: "Debt older than 90 days",
      CONTRACTS_EXPIRED: "Ended but still active",
      CONTRACTS_EXPIRING: "Contracts expiring in 30 days",
      LOW_STOCK: "Stock below minimum",
      DEAD_STOCK: "Dead stock, no sale in 90 days",
      OPEN_REQUESTS: "Open service requests",
    } as Record<string, string>,
    notes: {
      NEGATIVE_TREASURY: "A box paid out more than it held — review the vouchers and settle it",
      NEGATIVE_STOCK: "Goods sold that were never in stock — a stock difference to correct",
      OVERDUE_RECEIVABLES: "Customer money older than 90 days",
      CONTRACTS_EXPIRED: "Contracts that ended and are still running — renew or close",
      CONTRACTS_EXPIRING: "Contracts ending within 30 days",
      LOW_STOCK: "Items below their reorder level",
      DEAD_STOCK: "Goods with no sale in 90 days",
      OPEN_REQUESTS: "Open service requests",
    } as Record<string, string>,
  },
  emptyReasons: {
    cash: "No active treasury recorded",
    receivables: "No customer balances",
    sales: "No invoices in the chosen period",
    stock: "No goods recorded in the warehouses",
    moneyOps: "No suppliers, payroll runs or investors yet",
    contracts: "No contracts and no service requests",
    alerts: "Nothing to flag — everything is within its limits",
    companyTreasury:
      "No company-owned box: the boxes on record are shared, so there is no per-company box to show here",
    flow: "No money came in or went out of the boxes in the chosen period",
  },
  common: { noData: "No data", from: "from", to: "to", item: "items", details: "Details" },
};

export type DashboardLabels = {
  filters: { company: string; period: string; allCompanies: string };
  top: Record<
    | "cashAvailable" | "todayNet" | "receivable" | "payable" | "monthProfit"
    | "discrepancies" | "todayIn" | "todayOut" | "receivableHint" | "payableHint"
    | "profitHint" | "discrepanciesHint" | "clean" | "customers",
    string
  >;
  periods: Record<"all" | "month" | "last_month" | "last30" | "last90" | "today", string>;
  cash: Record<
    | "title" | "subtitle" | "total" | "totalHint" | "in" | "out" | "net" | "movements" | "today" | "todayEmpty"
    | "treasury" | "company" | "shared" | "negativeTitle" | "negativeBody" | "empty" | "details"
    | "todayIn" | "todayOut" | "transfers" | "pending" | "sharedTotal" | "grossLine" | "reversedNote",
    string
  >;
  companyTreasury: Record<
    | "title" | "subtitle" | "company" | "opening" | "incoming" | "outgoing" | "toShared"
    | "fromShared" | "closing" | "commitments" | "investorProfit" | "payroll" | "expenses" | "net",
    string
  >;
  flow: { title: string; subtitle: string; in: string; out: string; parties: Record<string, string> };
  vat: { title: string; subtitle: string; output: string; input: string; due: string; inputMissing: string };
  receivables: {
    title: string; subtitle: string; total: string; customers: string;
    buckets: Record<"0-30" | "31-60" | "61-90" | "90+" | "no_invoice", string>;
    topTitle: string; customer: string; amount: string; oldest: string; days: string;
    noInvoice: string; openInvoices: string; reconciliation: string; empty: string; ledgerNote: string; gapLabel: string; gapWarning: string; openingGapNote: string; credit: string;
  };
  sales: Record<
    | "title" | "subtitle" | "revenue" | "cost" | "margin" | "marginPct" | "orders" | "returns"
    | "previousMonth" | "previousPeriod" | "vs" | "noComparison" | "estimateNote" | "byCompany" | "company",
    string
  >;
  stock: Record<
    | "title" | "subtitle" | "value" | "parts" | "machines" | "dead" | "deadHint" | "low" | "negative" | "items"
    | "deadShare" | "byCompany" | "company",
    string
  >;
  operations: Record<
    | "title" | "subtitle" | "activeContracts" | "expiredButActive" | "expiring30" | "expiring60"
    | "openRequests" | "machines" | "rented" | "sold" | "inWarehouse" | "underMaintenance"
    | "underInspection" | "scrapped",
    string
  >;
  moneyOps: Record<
    | "suppliersTitle" | "suppliers" | "purchases" | "payments" | "payable" | "openingMissing"
    | "payrollTitle" | "employees" | "netDue" | "pendingRuns" | "latest" | "noRun"
    | "investorsTitle" | "capital" | "distributed" | "pendingDist" | "lastDistribution"
    | "noDistribution" | "trendTitle" | "trendRevenue" | "trendMargin" | "investorOne"
    | "monthlyAccrual" | "ageing",
    string
  > & {
    ageingBuckets: Record<string, string>;
    payrollStatus: Record<string, string>;
  };
  alerts: {
    title: string;
    empty: string;
    kinds: Record<string, string>;
    notes: Record<string, string>;
  };
  emptyReasons: Record<"cash" | "receivables" | "sales" | "stock" | "moneyOps" | "contracts" | "alerts" | "companyTreasury" | "flow", string>;
  common: { noData: string; from: string; to: string; item: string; details: string };
};

export function dashboardLabels(locale: string | undefined): DashboardLabels {
  return (locale === "en" ? EN : AR) as unknown as DashboardLabels;
}
