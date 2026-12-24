/**
 * The guides index had thirty overlapping categories for the same work:
 * «المالية» و«المالية والخزينة» و«الخزينة» و«المحاسبة»، و«المبيعات» و«المبيعات
 * والعملاء». A reader looking for the treasury guide had to guess which of four
 * shelves it sat on. Every category is folded into one of a few clear ones here,
 * so the index is a list a person can scan.
 */
const CANONICAL_AR = [
  "عام",
  "المبيعات والعملاء",
  "المشتريات والمخزون",
  "المالية والخزينة",
  "المحاسبة والتقارير",
  "الموارد البشرية",
  "الصيانة والورشة",
  "العقود والمستثمرون",
  "الصلاحيات والمستخدمون",
  "رسائل الأخطاء",
] as const;

export type GuideCategory = (typeof CANONICAL_AR)[number];

const MAP_AR: Record<string, GuideCategory> = {
  "عام": "عام",
  "خريطة الشاشات": "عام",
  "ترتيب يوم العمل": "عام",

  "المبيعات": "المبيعات والعملاء",
  "المبيعات والعملاء": "المبيعات والعملاء",
  "العملاء": "المبيعات والعملاء",

  "المشتريات": "المشتريات والمخزون",
  "المشتريات والمخزون": "المشتريات والمخزون",
  "المخزون": "المشتريات والمخزون",
  "المنتجات والتسعير": "المشتريات والمخزون",

  "المالية": "المالية والخزينة",
  "المالية والخزينة": "المالية والخزينة",
  "الخزينة": "المالية والخزينة",

  "المحاسبة": "المحاسبة والتقارير",
  "التقارير": "المحاسبة والتقارير",

  "الموارد البشرية": "الموارد البشرية",

  "الصيانة": "الصيانة والورشة",
  "الورشة": "الصيانة والورشة",

  "العقود": "العقود والمستثمرون",
  "المستثمرون": "العقود والمستثمرون",

  "الصلاحيات والمستخدمون": "الصلاحيات والمستخدمون",
  "المستخدمون والصلاحيات": "الصلاحيات والمستخدمون",
  "الإدارة": "الصلاحيات والمستخدمون",

  "رسائل الأخطاء": "رسائل الأخطاء",
  "رسائل الخطأ": "رسائل الأخطاء",

  "الإعدادات": "عام",
  "المبيعات والإعدادات": "المبيعات والعملاء",
  "الصلاحيات ونطاق البيانات": "الصلاحيات والمستخدمون",
  "الرواتب": "الموارد البشرية",
  "الماكينات": "الصيانة والورشة",
  "العقود والماكينات": "العقود والمستثمرون",
};

/** English shelves, folded the same way so the two languages read alike. */
const MAP_EN: Record<string, string> = {
  General: "عام",
  "Screen map": "عام",
  "Working day order": "عام",
  Sales: "المبيعات والعملاء",
  "Sales & customers": "المبيعات والعملاء",
  Customers: "المبيعات والعملاء",
  Purchases: "المشتريات والمخزون",
  "Purchases & inventory": "المشتريات والمخزون",
  Inventory: "المشتريات والمخزون",
  "Products & pricing": "المشتريات والمخزون",
  Finance: "المالية والخزينة",
  "Finance & treasury": "المالية والخزينة",
  Treasury: "المالية والخزينة",
  Accounting: "المحاسبة والتقارير",
  Reports: "المحاسبة والتقارير",
  HR: "الموارد البشرية",
  Maintenance: "الصيانة والورشة",
  Workshop: "الصيانة والورشة",
  Contracts: "العقود والمستثمرون",
  Investors: "العقود والمستثمرون",
  "Permissions and users": "الصلاحيات والمستخدمون",
  Administration: "الصلاحيات والمستخدمون",
  "Error messages": "رسائل الأخطاء",
  Settings: "عام",
  "Sales & settings": "المبيعات والعملاء",
  "Permissions & data scope": "الصلاحيات والمستخدمون",
  Payroll: "الموارد البشرية",
  Machines: "الصيانة والورشة",
  "Contracts and machines": "العقود والمستثمرون",
  "Products and pricing": "المشتريات والمخزون",
  "The working day": "عام",
};

/** The shelf a guide belongs to. An unknown category keeps its own name. */
export function guideCategory(category: string): string {
  const text = category.trim();
  return MAP_AR[text] ?? MAP_EN[text] ?? text;
}

/** Every shelf, in reading order, with the categories that folded into it. */
export function guideShelfOrder(categories: string[]): string[] {
  const present = new Set(categories.map(guideCategory));
  const known: string[] = CANONICAL_AR.filter((name) => present.has(name));
  const rest = Array.from(present).filter((name) => !(CANONICAL_AR as readonly string[]).includes(name));
  return [...known, ...rest];
}
