import { parseCsv } from "@/lib/csv";
import { isValidEmail } from "@/lib/validators";
import {
  CONTRACT_COLUMNS as CONTRACT_REGISTRY_COLUMNS,
  CUSTOMER_COLUMNS as CUSTOMER_REGISTRY_COLUMNS,
  INVESTOR_COLUMNS as INVESTOR_REGISTRY_COLUMNS,
  MACHINE_COLUMNS as MACHINE_REGISTRY_COLUMNS,
  PRODUCT_COLUMNS as PRODUCT_REGISTRY_COLUMNS,
  SUPPLIER_COLUMNS as SUPPLIER_REGISTRY_COLUMNS,
  toImportColumns,
} from "@/lib/entity-columns";

export type FieldType = "text" | "email" | "number" | "date" | "boolean" | "enum";

export interface ImportColumn {
  key: string;
  /** Exported for reference only: matched so the file is not "unknown", never imported. */
  readOnly?: boolean;
  labelAr: string;
  labelEn: string;
  aliases: string[];
  required?: boolean;
  /** Balances may be negative: a customer in credit, a supplier we advanced. */
  allowNegative?: boolean;
  type: FieldType;
  enumMap?: Record<string, string>;
  sample: string;
}

export interface ImportError {
  row: number;
  field: string;
  message: string;
}

export type EntityKey = "customers" | "machines" | "suppliers" | "products" | "investors" | "contracts";

export const CUSTOMER_COLUMNS: ImportColumn[] = toImportColumns(CUSTOMER_REGISTRY_COLUMNS);

export const MACHINE_COLUMNS: ImportColumn[] = toImportColumns(MACHINE_REGISTRY_COLUMNS);

export const SUPPLIER_COLUMNS: ImportColumn[] = toImportColumns(SUPPLIER_REGISTRY_COLUMNS);

/**
 * Products are owned by a company, so `companyName` is required and resolves to
 * a companyId exactly as it does for suppliers. The columns deliberately mirror
 * what the products export writes, so a file exported from one company can be
 * edited and imported straight back without losing the prices.
 */
// The products catalogue is the first entity on the shared column registry:
// export, import and print all read the same list, so an exported workbook
// comes back with columns the importer recognises.
export const PRODUCT_COLUMNS: ImportColumn[] = toImportColumns(PRODUCT_REGISTRY_COLUMNS);

export const INVESTOR_COLUMNS: ImportColumn[] = toImportColumns(INVESTOR_REGISTRY_COLUMNS);

export const CONTRACT_COLUMNS: ImportColumn[] = toImportColumns(CONTRACT_REGISTRY_COLUMNS);

const ENTITY_COLUMNS: Record<EntityKey, ImportColumn[]> = {
  customers: CUSTOMER_COLUMNS,
  machines: MACHINE_COLUMNS,
  suppliers: SUPPLIER_COLUMNS,
  products: PRODUCT_COLUMNS,
  investors: INVESTOR_COLUMNS,
  contracts: CONTRACT_COLUMNS,
};

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export function getColumns(entity: EntityKey): ImportColumn[] {
  return ENTITY_COLUMNS[entity];
}

export interface ParsedTable {
  records: Record<string, string>[];
  errors: ImportError[];
  /** Columns that exist in the file but not in the schema: reported, never fatal. */
  warnings: ImportError[];
}

export function parseCsvRecords(csv: string, entity: EntityKey): ParsedTable {
  const columns = getColumns(entity);
  const rows = parseCsv(csv);
  const errors: ImportError[] = [];
  const warnings: ImportError[] = [];

  if (rows.length === 0) {
    errors.push({ row: 0, field: "", message: "الملف فارغ أو لا يحتوي على بيانات" });
    return { records: [], errors, warnings };
  }

  const headerRow = rows[0];
  const colIndex = new Map<string, number>();
  const matched = new Set<number>();

  headerRow.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    const column = columns.find(
      (c) => normalizeHeader(c.key) === normalized || c.aliases.some((a) => normalizeHeader(a) === normalized)
    );
    if (column) {
      if (!colIndex.has(column.key)) colIndex.set(column.key, index);
      matched.add(index);
    }
  });

  for (const column of columns) {
    if (column.required && !colIndex.has(column.key)) {
      errors.push({
        row: 0,
        field: column.key,
        message: `عمود مطلوب مفقود في الملف: ${column.labelAr} (${column.key})`,
      });
    }
  }

  headerRow.forEach((header, index) => {
    if (!matched.has(index) && header.trim() !== "") {
      // An extra column is not a reason to reject the whole file: say so and
      // carry on, otherwise a workbook from a newer build stops importing.
      warnings.push({ row: 0, field: header.trim(), message: `عمود غير معروف وسيتم تجاهله: ${header.trim()}` });
    }
  });

  const records: Record<string, string>[] = [];
  rows.slice(1).forEach((row, rowIndex) => {
    const record: Record<string, string> = {};
    for (const column of columns) {
      const idx = colIndex.get(column.key);
      if (idx === undefined) continue;
      record[column.key] = (row[idx] ?? "").trim();
    }
    const isEmpty = Object.values(record).every((v) => v === "");
    if (!isEmpty) records.push({ ...record, __row: String(rowIndex + 2) });
  });

  if (records.length === 0 && errors.length === 0) {
    errors.push({ row: 0, field: "", message: "لا توجد صفوف بيانات في الملف" });
  }

  return { records, errors, warnings };
}

export function parseFlexibleDate(value: string): Date | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (match) {
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return isNaN(d.getTime()) ? null : d;
  }
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(trimmed);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return new Date(Date.UTC(Number(match[3]), month - 1, day));
  }
  return null;
}

function parseBooleanValue(value: string): boolean | null {
  const v = value.trim().toLowerCase();
  if (["نعم", "true", "1", "y", "yes", "صح"].includes(v)) return true;
  if (["لا", "false", "0", "n", "no"].includes(v)) return false;
  return null;
}

const ARABIC_INDIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC_DIGITS[d] ?? d);
}

function parseNumberValue(value: string): number | null {
  const cleaned = normalizeDigits(value.replace(/[,\s]/g, "")).replace(/٫/g, ".");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export interface ValidateOptions {
  existingKeys?: Set<string>;
  passthroughKeys?: string[];
  /**
   * Keep `__row` on the returned row. The customer importer has to match a
   * validated row back to the company cell and to the conflict the preview
   * showed, and the row number is the only thing that survives validation.
   */
  keepRow?: boolean;
}

export interface ValidateResult {
  valid: Record<string, unknown>[];
  errors: ImportError[];
}

function duplicateKey(entity: EntityKey, rec: Record<string, string>): string | null {
  switch (entity) {
    case "customers":
      return rec.name ? `${rec.name.trim().toLowerCase()}|${(rec.phone || "").replace(/\s/g, "")}` : null;
    case "machines":
      return rec.serialNumber ? rec.serialNumber.trim().toLowerCase() : null;
    case "suppliers":
      return rec.name ? rec.name.trim().toLowerCase() : null;
    case "products":
      // Two companies may legitimately stock the same product name, so the
      // company is part of the identity — without it, importing company B's
      // file would be rejected as a duplicate of company A's.
      return rec.name ? `${(rec.companyId || "").trim()}|${rec.name.trim().toLowerCase()}` : null;
    case "investors":
      return rec.name ? `${(rec.companyId || "").trim()}|${rec.name.trim().toLowerCase()}` : null;
    case "contracts":
      return rec.contractNumber ? rec.contractNumber.trim().toLowerCase() : null;
  }
}

export function validateRecords(
  entity: EntityKey,
  records: Record<string, string>[],
  options: ValidateOptions = {}
): ValidateResult {
  const columns = getColumns(entity);
  const valid: Record<string, unknown>[] = [];
  const errors: ImportError[] = [];
  const seenInFile = new Set<string>();
  const existingKeys = options.existingKeys ?? new Set<string>();

  for (const record of records) {
    const rowNum = Number(record.__row ?? "0");
    let rowValid = true;
    const fail = (field: string, message: string) => {
      errors.push({ row: rowNum, field, message });
      rowValid = false;
    };

    const data: Record<string, unknown> = {};
    for (const key of options.passthroughKeys ?? []) {
      if (record[key] !== undefined) data[key] = record[key];
    }

    for (const column of columns) {
      if (column.readOnly) continue;
      const raw = record[column.key] ?? "";

      if (raw === "") {
        if (column.required) {
          fail(column.key, `${column.labelAr}: قيمة مطلوبة`);
        }
        continue;
      }

      if (raw.length > 500) {
        fail(column.key, `${column.labelAr}: القيمة طويلة جداً (الحد 500 حرف)`);
        continue;
      }

      switch (column.type) {
        case "email":
          if (!isValidEmail(raw)) {
            fail(column.key, `${column.labelAr}: بريد إلكتروني غير صالح (${raw})`);
          } else {
            data[column.key] = raw;
          }
          break;
        case "number": {
          const n = parseNumberValue(raw);
          if (n === null || (n < 0 && !column.allowNegative)) {
            fail(column.key, `${column.labelAr}: قيمة رقمية غير صالحة (${raw})`);
          } else {
            data[column.key] = n;
          }
          break;
        }
        case "date": {
          const d = parseFlexibleDate(raw);
          if (!d) {
            fail(column.key, `${column.labelAr}: تاريخ غير صالح (${raw}) — استخدم YYYY-MM-DD أو DD/MM/YYYY`);
          } else {
            data[column.key] = d;
          }
          break;
        }
        case "boolean": {
          const b = parseBooleanValue(raw);
          if (b === null) {
            fail(column.key, `${column.labelAr}: قيمة غير صالحة (${raw}) — استخدم نعم أو لا`);
          } else {
            data[column.key] = b;
          }
          break;
        }
        case "enum": {
          const canonical = column.enumMap?.[raw.toLowerCase()] ?? column.enumMap?.[raw];
          if (!canonical) {
            fail(column.key, `${column.labelAr}: قيمة غير صالحة (${raw}) — القيم المقبولة: ${Object.keys(column.enumMap || {}).filter((k) => !k.includes("_")).join("، ")}`);
          } else {
            data[column.key] = canonical;
          }
          break;
        }
        default:
          data[column.key] = raw;
      }
    }

    if (!rowValid) continue;

    if (entity === "customers") data.customerType = data.customerType ?? "INDIVIDUAL";
    if (entity === "customers") data.creditLimit = data.creditLimit ?? 0;
    if (entity === "machines") {
      data.currentStatus = data.currentStatus ?? "IN_WAREHOUSE";
      data.isColor = data.isColor ?? false;
    }
    if (entity === "products") {
      // A bare list of model names is the common case, so default to a machine
      // and leave the prices and stock at zero rather than rejecting the row.
      data.productType = data.productType ?? "MACHINE";
      data.purchasePrice = data.purchasePrice ?? 0;
      data.wholesalePrice = data.wholesalePrice ?? 0;
      data.retailPrice = data.retailPrice ?? 0;
      data.stock = data.stock ?? 0;
    }

    const dupKey = duplicateKey(entity, record);
    if (dupKey) {
      if (seenInFile.has(dupKey)) {
        fail(duplicateField(entity), "صف مكرر داخل نفس الملف");
        continue;
      }
      if (existingKeys.has(dupKey)) {
        fail(duplicateField(entity), "هذا السجل موجود بالفعل في قاعدة البيانات");
        continue;
      }
      seenInFile.add(dupKey);
    }

    if (options.keepRow) data.__row = rowNum;
    else delete data.__row;
    valid.push(data);
  }

  return { valid, errors };
}

function duplicateField(entity: EntityKey): string {
  switch (entity) {
    case "customers":
      return "name";
    case "machines":
      return "serialNumber";
    case "suppliers":
      return "name";
    case "products":
      return "name";
    case "investors":
      return "name";
    case "contracts":
      return "contractNumber";
  }
}
