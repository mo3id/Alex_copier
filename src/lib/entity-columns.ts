import type { ImportColumn } from "@/lib/import-schemas";

/**
 * One column registry per entity, shared by export, import and print.
 *
 * The page used to build its export headers from i18n while the importer read
 * its own list in lib/import-schemas, so the two drifted: a file the page
 * exported came back with columns the importer did not recognise and the whole
 * import was rejected. Every consumer now reads the same rows from here, so the
 * labels, the order and the meaning of a column cannot diverge again.
 */

export type ColumnRole =
  /** Stored on the record and accepted on import. */
  | "field"
  /** Computed or related data: exported and printed, ignored on import. */
  | "readOnly"
  /** A name that points at another record (company, customer, supplier). */
  | "relation";

export type ColumnType = "text" | "email" | "number" | "date" | "boolean" | "enum";

export interface EntityColumn {
  key: string;
  labelAr: string;
  labelEn: string;
  type: ColumnType;
  /** A balance may be negative: a customer in credit, a supplier we advanced. */
  allowNegative?: boolean;
  role: ColumnRole;
  required?: boolean;
  aliases?: string[];
  enumMap?: Record<string, string>;
  sample?: string;
  /** How the value is written to a workbook or a print table. */
  value: (row: Record<string, unknown>, ctx: { locale: "ar" | "en"; labels: { machine: string; sparePart: string } }) => string;
}

export type EntityKey =
  | "products"
  | "suppliers"
  | "customers"
  | "machines"
  | "warehouses"
  | "investors"
  | "contracts";

const text = (value: unknown): string => (value == null ? "" : String(value));

export const PRODUCT_COLUMNS: EntityColumn[] = [
  {
    key: "name", labelAr: "اسم المنتج", labelEn: "Product name", type: "text", role: "field",
    required: true, aliases: ["المنتج", "الاسم", "اسم المنتج", "name", "product name", "product"], sample: "كيوسيرا 406",
    value: (row) => text(row.name),
  },
  {
    key: "companyName", labelAr: "الشركة التابعة", labelEn: "Belongs to company", type: "text", role: "relation",
    required: true, aliases: ["الشركة", "companyname", "company", "belongs to company"], sample: "شركة جملة آلات",
    value: (row) => {
      const company = row.company as { name?: string; nameAr?: string | null } | null | undefined;
      return company?.nameAr || company?.name || "";
    },
  },
  {
    key: "productType", labelAr: "النوع", labelEn: "Type", type: "enum", role: "field",
    aliases: ["نوع المنتج", "النوع", "producttype", "product type"],
    // Every Arabic label the importer accepted before the registry existed:
    // dropping one turned an ordinary catalogue into "قيمة غير صالحة".
    enumMap: {
      "آلة": "MACHINE",
      "ماكين": "MACHINE",
      "ماكينة": "MACHINE",
      "قطعة غيار": "SPARE_PART",
      "قطع غيار": "SPARE_PART",
      "قطع": "SPARE_PART",
      machine: "MACHINE",
      "spare part": "SPARE_PART",
      sparepart: "SPARE_PART",
      spare_part: "SPARE_PART",
    },
    sample: "ماكينة",
    value: (row, ctx) => (row.productType === "SPARE_PART" ? ctx.labels.sparePart : ctx.labels.machine),
  },
  {
    key: "sku", labelAr: "كود المنتج", labelEn: "SKU", type: "text", role: "field",
    aliases: ["الكود", "رمز المنتج", "sku", "code"], sample: "KYC-406",
    value: (row) => text(row.sku),
  },
  {
    key: "brand", labelAr: "الماركة", labelEn: "Brand", type: "text", role: "field",
    aliases: ["المصنع", "brand", "manufacturer"], sample: "Kyocera",
    value: (row) => text(row.brand),
  },
  {
    key: "purchasePrice", labelAr: "سعر الشراء", labelEn: "Purchase price", type: "number", role: "field",
    aliases: ["purchaseprice"], sample: "0",
    value: (row) => (row.purchasePrice == null ? "" : String(row.purchasePrice)),
  },
  {
    key: "wholesalePrice", labelAr: "سعر الجملة", labelEn: "Wholesale price", type: "number", role: "field",
    aliases: ["الجملة", "wholesaleprice"], sample: "0",
    value: (row) => (row.wholesalePrice == null ? "" : String(row.wholesalePrice)),
  },
  {
    key: "retailPrice", labelAr: "سعر التجزئة", labelEn: "Retail price", type: "number", role: "field",
    aliases: ["سعر البيع", "التجزئة", "retailprice"], sample: "0",
    value: (row) => (row.retailPrice == null ? "" : String(row.retailPrice)),
  },
  {
    // The importer has always accepted a description; the export simply never
    // wrote it, so an exported catalogue lost the field on the way back.
    key: "description", labelAr: "الوصف", labelEn: "Description", type: "text", role: "field",
    aliases: ["description", "notes"], sample: "",
    value: (row) => text(row.description),
  },
  {
    // Stock is the sum across warehouses, which an import cannot set directly:
    // it is exported and printed, and ignored when a file is read back.
    // Importable: the import seeds the company's main warehouse from this
    // column, so treating it as read-only silently dropped the quantity.
    key: "stock", labelAr: "الكمية", labelEn: "Quantity", type: "number", role: "field",
    aliases: ["الكمية المتاحة", "الرصيد", "quantity", "qty"], sample: "0",
    value: (row, ctx) => {
      const stock = row.__stock as number | undefined;
      return stock == null ? "" : String(stock);
    },
  },
];

/**
 * Suppliers. Stored fields are writable; the order count and the balance are
 * computed from documents, so they are exported and printed but never imported.
 * The company is a relation, resolved by name on import.
 */
export const SUPPLIER_COLUMNS: EntityColumn[] = [
  {
    key: "name", labelAr: "اسم المورد", labelEn: "Supplier name", type: "text", role: "field",
    required: true, aliases: ["اسم المورد", "الاسم", "name", "supplier name"], sample: "شركة المستقبل للتوريدات",
    value: (row) => text(row.name),
  },
  {
    key: "companyName", labelAr: "الشركة التابعة", labelEn: "Belongs to company", type: "text", role: "relation",
    required: true, aliases: ["الشركة التابعة", "الشركة", "companyname", "company", "belongs to company"], sample: "شركة جملة آلات",
    value: (row) => {
      const company = row.company as { name?: string; nameAr?: string | null } | null | undefined;
      return company?.nameAr || company?.name || "";
    },
  },
  {
    key: "contactName", labelAr: "جهة الاتصال", labelEn: "Contact person", type: "text", role: "field",
    aliases: ["جهة الاتصال", "contactname", "contact person"], sample: "أ. كريم",
    value: (row) => text(row.contactName),
  },
  {
    key: "phone", labelAr: "الهاتف", labelEn: "Phone", type: "text", role: "field",
    aliases: ["الهاتف", "التليفون", "phone", "mobile"], sample: "01112223334",
    value: (row) => text(row.phone),
  },
  {
    key: "email", labelAr: "البريد الإلكتروني", labelEn: "Email", type: "email", role: "field",
    aliases: ["البريد الإلكتروني", "الايميل", "email"], sample: "supplier@example.com",
    value: (row) => text(row.email),
  },
  {
    key: "address", labelAr: "العنوان", labelEn: "Address", type: "text", role: "field",
    aliases: ["العنوان", "address"], sample: "سموحة، الإسكندرية",
    value: (row) => text(row.address),
  },
  {
    key: "taxNumber", labelAr: "الرقم الضريبي", labelEn: "Tax number", type: "text", role: "field",
    aliases: ["الرقم الضريبي", "taxnumber", "tax number"], sample: "987-654-321",
    value: (row) => text(row.taxNumber),
  },
  {
    key: "ordersCount", labelAr: "عدد الفواتير", labelEn: "Orders", type: "number", role: "readOnly",
    value: (row) => (row.ordersCount == null ? "" : String(row.ordersCount)),
  },
  {
    // Importable: a sheet of suppliers usually carries what the company owes
    // each one, and dropping that column silently is how a go-live lost its
    // payables. Positive = we owe him, negative = we paid him in advance.
    key: "balance", labelAr: "الرصيد المستحق", labelEn: "Balance due", type: "number", role: "field",
    allowNegative: true,
    aliases: ["الرصيد الافتتاحي", "openingbalance", "balance"],
    value: (row) => (row.balance == null ? "" : String(row.balance)),
  },
];

/**
 * Customers. These are the columns the customers page has always written, so a
 * file it exports imports back instead of being rejected for columns the
 * importer did not know. The company list is exported and printed but
 * read-only: a customer's company links live in their own table, and importing
 * a joined string would attach the wrong company or none.
 */
export const CUSTOMER_COLUMNS: EntityColumn[] = [
  {
    key: "name", labelAr: "الاسم", labelEn: "Name", type: "text", role: "field",
    required: true, aliases: ["اسم العميل", "name", "customer name"], sample: "محمد أحمد علي",
    value: (row) => text(row.name),
  },
  {
    // The importer has always accepted a contact person; without the column
    // here an imported sheet would drop it silently.
    key: "contactPerson", labelAr: "جهة الاتصال", labelEn: "Contact person", type: "text", role: "field",
    aliases: ["contactperson", "contact person"], sample: "أ. سعيد",
    value: (row) => text(row.contactPerson),
  },
  {
    key: "phone", labelAr: "الهاتف", labelEn: "Phone", type: "text", role: "field",
    aliases: ["التليفون", "الموبايل", "phone", "mobile"], sample: "01001234567",
    value: (row) => text(row.phone),
  },
  {
    // A relation, not a read-only column: the importer resolves the names and
    // links the customer to every company listed, so the row shows up under
    // each of those company tabs.
    key: "companyNames", labelAr: "الشركات", labelEn: "Companies", type: "text", role: "relation",
    aliases: ["الشركة", "الشركات التابعة", "companies", "company"],
    value: (row) => text(row.__companies),
  },
  {
    key: "engineerName", labelAr: "المهندس المسؤول", labelEn: "Responsible engineer", type: "text", role: "readOnly",
    aliases: ["المهندس", "engineer"],
    value: (row) => {
      const engineer = row.engineer as { name?: string } | null | undefined;
      return text(engineer?.name);
    },
  },
  {
    key: "email", labelAr: "البريد الإلكتروني", labelEn: "Email", type: "email", role: "field",
    aliases: ["الايميل", "email"], sample: "client@example.com",
    value: (row) => text(row.email),
  },
  {
    key: "address", labelAr: "العنوان", labelEn: "Address", type: "text", role: "field",
    aliases: ["address"], sample: "شارع الجمهورية، محطة الرمل",
    value: (row) => text(row.address),
  },
  {
    key: "city", labelAr: "المدينة", labelEn: "City", type: "text", role: "field",
    aliases: ["city"], sample: "الإسكندرية",
    value: (row) => text(row.city),
  },
  {
    key: "governorate", labelAr: "المحافظة", labelEn: "Governorate", type: "text", role: "field",
    aliases: ["governorate"], sample: "الإسكندرية",
    value: (row) => text(row.governorate),
  },
  {
    key: "taxNumber", labelAr: "الرقم الضريبي", labelEn: "Tax number", type: "text", role: "field",
    aliases: ["taxnumber", "tax number"], sample: "123-456-789",
    value: (row) => text(row.taxNumber),
  },
  {
    key: "creditLimit", labelAr: "حد الائتمان", labelEn: "Credit limit", type: "number", role: "field",
    aliases: ["creditlimit"], sample: "50000",
    value: (row) => (row.creditLimit == null ? "" : String(row.creditLimit)),
  },
  {
    key: "paymentTerms", labelAr: "شروط الدفع", labelEn: "Payment terms", type: "text", role: "field",
    aliases: ["paymentterms", "payment terms"], sample: "آجل 30 يوم",
    value: (row) => text(row.paymentTerms),
  },
  {
    // The opening balance of a customer, importable for the same reason: a
    // sheet of customers is a sheet of debts. Negative = he is in credit.
    key: "totalDebt", labelAr: "إجمالي المديونية", labelEn: "Total debt", type: "number", role: "field",
    allowNegative: true,
    aliases: ["totaldebt"],
    value: (row) => (row.totalDebt == null ? "" : String(row.totalDebt)),
  },
  {
    key: "remainingDebt", labelAr: "المديونية المتبقية", labelEn: "Remaining debt", type: "number", role: "field",
    allowNegative: true,
    aliases: ["remainingdebt"],
    value: (row) => (row.remainingDebt == null ? "" : String(row.remainingDebt)),
  },
  {
    key: "lastPaymentDate", labelAr: "آخر دفعة", labelEn: "Last payment", type: "date", role: "readOnly",
    aliases: ["lastpayment"],
    value: (row) => text(row.__lastPayment),
  },
  {
    key: "customerType", labelAr: "نوع العميل", labelEn: "Customer type", type: "enum", role: "field",
    aliases: ["النوع", "customertype", "type"],
    enumMap: { فرد: "INDIVIDUAL", شركة: "COMPANY", individual: "INDIVIDUAL", company: "COMPANY" },
    sample: "فرد",
    value: (row, ctx) => {
      if (row.customerType === "COMPANY") return ctx.locale === "en" ? "Company" : "شركة";
      return ctx.locale === "en" ? "Individual" : "فرد";
    },
  },
  {
    key: "isActive", labelAr: "الحالة", labelEn: "Status", type: "boolean", role: "readOnly",
    aliases: ["status"],
    value: (row, ctx) => {
      const active = row.isActive !== false;
      if (ctx.locale === "en") return active ? "Active" : "Inactive";
      return active ? "نشط" : "غير نشط";
    },
  },
];

/**
 * Machines. The delivery counters used to be one column holding "black/color",
 * which the importer could not read back; they are two columns now. The current
 * owner is exported and printed but read-only, because it points at a customer
 * record and importing a name would attach the wrong one.
 */
export const MACHINE_COLUMNS: EntityColumn[] = [
  {
    key: "serialNumber", labelAr: "رقم التسلسل", labelEn: "Serial number", type: "text", role: "field",
    required: true, aliases: ["السيريال", "serialnumber", "serial", "serial number"], sample: "SN-2024-001",
    value: (row) => text(row.serialNumber),
  },
  {
    key: "manufacturer", labelAr: "الماركة", labelEn: "Manufacturer", type: "text", role: "field",
    aliases: ["المصنع", "manufacturer", "brand"], sample: "Canon",
    value: (row) => text(row.manufacturer),
  },
  {
    key: "model", labelAr: "الموديل", labelEn: "Model", type: "text", role: "field",
    aliases: ["model"], sample: "IR2525",
    value: (row) => text(row.model),
  },
  {
    key: "deliveryBlack", labelAr: "عداد أسود", labelEn: "Black counter", type: "number", role: "field",
    aliases: ["عداد اسود", "deliveryblack", "black counter"], sample: "12000",
    value: (row) => (row.deliveryBlack == null ? "" : String(row.deliveryBlack)),
  },
  {
    key: "deliveryColor", labelAr: "عداد ألوان", labelEn: "Colour counter", type: "number", role: "field",
    aliases: ["عداد الوان", "deliverycolor", "colour counter", "color counter"], sample: "4000",
    value: (row) => (row.deliveryColor == null ? "" : String(row.deliveryColor)),
  },
  {
    key: "isPrinter", labelAr: "طابعة", labelEn: "Printer", type: "boolean", role: "field",
    aliases: ["isprinter", "printer"], sample: "لا",
    value: (row, ctx) => {
      const yes = row.isPrinter === true;
      if (ctx.locale === "en") return yes ? "Yes" : "No";
      return yes ? "نعم" : "لا";
    },
  },
  {
    key: "isColor", labelAr: "ملون؟", labelEn: "Colour?", type: "boolean", role: "field",
    aliases: ["ملون", "iscolor", "color"], sample: "لا",
    value: (row, ctx) => {
      const yes = row.isColor === true;
      if (ctx.locale === "en") return yes ? "Yes" : "No";
      return yes ? "نعم" : "لا";
    },
  },
  {
    key: "currentStatus", labelAr: "الحالة", labelEn: "Status", type: "enum", role: "field",
    aliases: ["currentstatus", "status"],
    enumMap: {
      "في المستودع": "IN_WAREHOUSE", مستودع: "IN_WAREHOUSE", مباع: "SOLD", مؤجر: "RENTED",
      "تحت الصيانة": "UNDER_MAINTENANCE", "تحت الفحص": "UNDER_INSPECTION", مهمل: "SCRAPPED",
      scrapped: "SCRAPPED", in_warehouse: "IN_WAREHOUSE", sold: "SOLD", rented: "RENTED",
    },
    sample: "في المستودع",
    value: (row, ctx) => {
      const labels: Record<string, [string, string]> = {
        IN_WAREHOUSE: ["في المستودع", "In warehouse"],
        SOLD: ["مباع", "Sold"],
        RENTED: ["مؤجر", "Rented"],
        UNDER_MAINTENANCE: ["تحت الصيانة", "Under maintenance"],
        UNDER_INSPECTION: ["تحت الفحص", "Under inspection"],
        SCRAPPED: ["مهمل", "Scrapped"],
      };
      const pair = labels[String(row.currentStatus)];
      return pair ? pair[ctx.locale === "en" ? 1 : 0] : text(row.currentStatus);
    },
  },
  {
    key: "purchasePrice", labelAr: "سعر الشراء", labelEn: "Purchase price", type: "number", role: "field",
    aliases: ["purchaseprice", "cost"], sample: "45000",
    value: (row) => (row.purchasePrice == null ? "" : String(row.purchasePrice)),
  },
  {
    key: "purchaseDate", labelAr: "تاريخ الشراء", labelEn: "Purchase date", type: "date", role: "field",
    aliases: ["purchasedate"], sample: "2024-05-15",
    value: (row) => text(row.__purchaseDate),
  },
  {
    key: "currentOwner", labelAr: "المالك الحالي", labelEn: "Current owner", type: "text", role: "readOnly",
    aliases: ["currentowner", "owner"],
    value: (row) => {
      const owner = row.currentOwner as { name?: string } | null | undefined;
      return text(owner?.name);
    },
  },
];


/**
 * Investors. A sheet of investors is a sheet of capital and an agreed monthly
 * profit, so both are importable; the company is a relation resolved by name.
 */
export const INVESTOR_COLUMNS: EntityColumn[] = [
  {
    key: "name", labelAr: "اسم المستثمر", labelEn: "Investor name", type: "text", role: "field",
    required: true, aliases: ["الاسم", "investor name", "name"], sample: "أ. محمد السيد",
    value: (row) => text(row.name),
  },
  {
    key: "companyName", labelAr: "الشركة", labelEn: "Company", type: "text", role: "relation",
    required: true, aliases: ["الشركة التابعة", "company", "companyname"], sample: "شركة القطاعي",
    value: (row) => {
      const company = row.company as { name?: string; nameAr?: string | null } | null | undefined;
      return company?.nameAr || company?.name || "";
    },
  },
  {
    key: "phone", labelAr: "الهاتف", labelEn: "Phone", type: "text", role: "field",
    aliases: ["التليفون", "phone", "mobile"], sample: "01001234567",
    value: (row) => text(row.phone),
  },
  {
    key: "email", labelAr: "البريد الإلكتروني", labelEn: "Email", type: "email", role: "field",
    aliases: ["الايميل", "email"], sample: "investor@example.com",
    value: (row) => text(row.email),
  },
  {
    key: "investedAmount", labelAr: "رأس المال", labelEn: "Invested amount", type: "number", role: "field",
    aliases: ["المبلغ المدفوع", "investedamount", "capital"], sample: "5000",
    value: (row) => (row.investedAmount == null ? "" : String(row.investedAmount)),
  },
  {
    key: "monthlyProfit", labelAr: "الربح الشهري", labelEn: "Monthly profit", type: "number", role: "field",
    aliases: ["monthlyprofit", "profit"], sample: "500",
    value: (row) => (row.monthlyProfit == null ? "" : String(row.monthlyProfit)),
  },
];

/**
 * Contracts. The customer and the company are named, never their ids; the
 * contract number is generated when the sheet does not carry one.
 */
export const CONTRACT_COLUMNS: EntityColumn[] = [
  {
    key: "contractNumber", labelAr: "رقم العقد", labelEn: "Contract number", type: "text", role: "field",
    aliases: ["رقم المستند", "contractnumber", "contract number"], sample: "CN-2026-0001",
    value: (row) => text(row.contractNumber),
  },
  {
    key: "customerName", labelAr: "العميل", labelEn: "Customer", type: "text", role: "relation",
    required: true, aliases: ["اسم العميل", "customer", "customername"], sample: "محمد أحمد علي",
    value: (row) => {
      const customer = row.customer as { name?: string } | null | undefined;
      return text(customer?.name);
    },
  },
  {
    key: "companyName", labelAr: "الشركة", labelEn: "Company", type: "text", role: "relation",
    required: true, aliases: ["الشركة التابعة", "company", "companyname"], sample: "شركة القطاعي",
    value: (row) => {
      const company = row.company as { name?: string; nameAr?: string | null } | null | undefined;
      return company?.nameAr || company?.name || "";
    },
  },
  {
    key: "contractType", labelAr: "نوع العقد", labelEn: "Contract type", type: "enum", role: "field",
    required: true,
    aliases: ["النوع", "contracttype", "contract type"],
    enumMap: {
      "صيانة": "MAINTENANCE_ONLY",
      "إيجار": "RENTAL",
      "ايجار": "RENTAL",
      maintenance: "MAINTENANCE_ONLY",
      rental: "RENTAL",
    },
    sample: "صيانة",
    value: (row, ctx) => {
      const value = String(row.contractType ?? "");
      if (value === "RENTAL") return ctx.locale === "en" ? "Rental" : "إيجار";
      return ctx.locale === "en" ? "Maintenance" : "صيانة";
    },
  },
  {
    key: "startDate", labelAr: "تاريخ البداية", labelEn: "Start date", type: "date", role: "field",
    required: true, aliases: ["startdate", "from"], sample: "2026-01-01",
    value: (row) => text(row.__startDate),
  },
  {
    key: "endDate", labelAr: "تاريخ النهاية", labelEn: "End date", type: "date", role: "field",
    required: true, aliases: ["enddate", "to"], sample: "2026-12-31",
    value: (row) => text(row.__endDate),
  },
  {
    key: "value", labelAr: "قيمة العقد", labelEn: "Contract value", type: "number", role: "field",
    required: true, aliases: ["القيمة", "value", "amount"], sample: "12000",
    value: (row) => (row.value == null ? "" : String(row.value)),
  },
  {
    key: "billingCycle", labelAr: "دورة الفوترة", labelEn: "Billing cycle", type: "enum", role: "field",
    required: true,
    aliases: ["billingcycle", "billing cycle"],
    enumMap: {
      "شهري": "MONTHLY",
      "ربع سنوي": "QUARTERLY",
      "نصف سنوي": "SEMI_ANNUAL",
      "سنوي": "YEARLY",
      monthly: "MONTHLY",
      quarterly: "QUARTERLY",
      yearly: "YEARLY",
    },
    sample: "شهري",
    value: (row, ctx) => {
      const map: Record<string, [string, string]> = {
        MONTHLY: ["شهري", "Monthly"],
        QUARTERLY: ["ربع سنوي", "Quarterly"],
        SEMI_ANNUAL: ["نصف سنوي", "Half-yearly"],
        YEARLY: ["سنوي", "Yearly"],
      };
      const pair = map[String(row.billingCycle ?? "")];
      return pair ? pair[ctx.locale === "en" ? 1 : 0] : text(row.billingCycle);
    },
  },
  {
    key: "paymentMethod", labelAr: "طريقة الدفع", labelEn: "Payment method", type: "enum", role: "field",
    aliases: ["paymentmethod", "payment method"],
    enumMap: { "كاش": "CASH", "آجل": "CREDIT", cash: "CASH", credit: "CREDIT" },
    sample: "كاش",
    value: (row, ctx) => {
      if (String(row.paymentMethod) === "CREDIT") return ctx.locale === "en" ? "Credit" : "آجل";
      return ctx.locale === "en" ? "Cash" : "كاش";
    },
  },
  {
    key: "notes", labelAr: "ملاحظات", labelEn: "Notes", type: "text", role: "field",
    aliases: ["notes", "ملاحظة"], sample: "",
    value: (row) => text(row.notes),
  },
];

/**
 * Warehouses. Exported and printed only: a warehouse is infrastructure, not
 * data to bulk-create, and importing one would silently duplicate the stock
 * containers the inventory rows already point at.
 */
export const WAREHOUSE_COLUMNS: EntityColumn[] = [
  {
    key: "name", labelAr: "اسم المستودع", labelEn: "Warehouse name", type: "text", role: "field",
    required: true, aliases: ["الاسم", "name"], sample: "مخزن قطع الغيار",
    value: (row) => text(row.name),
  },
  {
    key: "companyName", labelAr: "الشركة", labelEn: "Company", type: "text", role: "relation",
    required: true, aliases: ["الشركة التابعة", "company"], sample: "شركة جملة آلات",
    value: (row) => {
      const company = row.company as { name?: string; nameAr?: string | null } | null | undefined;
      return company?.nameAr || company?.name || "";
    },
  },
  {
    key: "isMain", labelAr: "المستودع الرئيسي", labelEn: "Main warehouse", type: "boolean", role: "field",
    aliases: ["رئيسي", "ismain"],
    value: (row, ctx) => {
      const yes = row.isMain === true;
      if (ctx.locale === "en") return yes ? "Yes" : "No";
      return yes ? "نعم" : "لا";
    },
  },
  {
    key: "itemsCount", labelAr: "عدد الأصناف", labelEn: "Items", type: "number", role: "readOnly",
    aliases: ["items", "itemscount"],
    value: (row) => {
      const count = (row._count as { inventory?: number } | null | undefined)?.inventory;
      return count == null ? "" : String(count);
    },
  },
  {
    key: "isActive", labelAr: "الحالة", labelEn: "Status", type: "boolean", role: "readOnly",
    aliases: ["status"],
    value: (row, ctx) => {
      const active = row.isActive !== false;
      if (ctx.locale === "en") return active ? "Active" : "Archived";
      return active ? "نشط" : "مؤرشف";
    },
  },
];

export const ENTITY_COLUMNS: Record<EntityKey, EntityColumn[]> = {
  products: PRODUCT_COLUMNS,
  suppliers: SUPPLIER_COLUMNS,
  customers: CUSTOMER_COLUMNS,
  machines: MACHINE_COLUMNS,
  warehouses: WAREHOUSE_COLUMNS,
  investors: INVESTOR_COLUMNS,
  contracts: CONTRACT_COLUMNS,
};

export function getEntityColumns(entity: EntityKey): EntityColumn[] {
  return ENTITY_COLUMNS[entity];
}

/** The importer's view: stored fields and relations only, never read-only columns. */
export function toImportColumns(columns: EntityColumn[]): ImportColumn[] {
  return columns
    .map((column) => ({
      key: column.key,
      labelAr: column.labelAr,
      labelEn: column.labelEn,
      // The header written by the exporter is the label, so the label is also
      // an alias: a file this page produced always finds its own columns.
      aliases: [...new Set([column.labelAr, column.labelEn, ...(column.aliases ?? [])])],
      required: column.required,
      type: column.type,
      allowNegative: column.allowNegative,
      enumMap: column.enumMap,
      sample: column.sample ?? "",
      readOnly: column.role === "readOnly",
    }));
}

export interface ExportPayload {
  headers: string[];
  rows: string[][];
  columnTypes: ("text" | "number" | "date" | "datetime")[];
  sheetName: string;
}

/**
 * Builds the one payload the page feeds to the workbook, the print button and
 * the importer, so all three describe the same table.
 */
export function buildExportPayload(
  entity: EntityKey,
  records: Record<string, unknown>[],
  locale: "ar" | "en",
  labels: { machine: string; sparePart: string },
  sheetName = entity,
): ExportPayload {
  const columns = getEntityColumns(entity);
  return {
    headers: columns.map((column) => (locale === "en" ? column.labelEn : column.labelAr)),
    rows: records.map((record) =>
      columns.map((column) => column.value(record, { locale, labels })),
    ),
    columnTypes: columns.map((column) =>
      column.type === "number" ? "number" : column.type === "date" ? "date" : "text",
    ),
    sheetName,
  };
}
