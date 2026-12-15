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
  role: ColumnRole;
  required?: boolean;
  aliases?: string[];
  enumMap?: Record<string, string>;
  sample?: string;
  /** How the value is written to a workbook or a print table. */
  value: (row: Record<string, unknown>, ctx: { locale: "ar" | "en"; labels: { machine: string; sparePart: string } }) => string;
}

export type EntityKey = "products";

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
    enumMap: { ماكينة: "MACHINE", "قطعة غيار": "SPARE_PART", machine: "MACHINE", "spare part": "SPARE_PART", sparepart: "SPARE_PART" },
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
    key: "stock", labelAr: "الكمية", labelEn: "Quantity", type: "number", role: "readOnly",
    aliases: ["الكمية المتاحة", "الرصيد", "quantity", "qty"], sample: "0",
    value: (row, ctx) => {
      const stock = row.__stock as number | undefined;
      return stock == null ? "" : String(stock);
    },
  },
];

export const ENTITY_COLUMNS: Record<EntityKey, EntityColumn[]> = {
  products: PRODUCT_COLUMNS,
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
