import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";
import { normalizeProductName } from "@/lib/product-uniqueness";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

export interface ProductImportResult {
  created: number;
  errors: ImportError[];
  /** Columns in the file that the schema does not know: reported, never fatal. */
  warnings: ImportError[];
  /** Rows read from the file, including the ones that failed. */
  total: number;
  /** Rows that pass validation and would be created. */
  ready: number;
  /** Rows carrying at least one error. */
  rejected: number;
  /** True when the call only checked the file and wrote nothing. */
  preview: boolean;
}

/**
 * Bulk-creates products from a CSV in the shape the products page exports.
 *
 * Lives outside the route so the API and the one-off catalogue loader run the
 * same code — a seed that drifts from the endpoint it is meant to prove is
 * worse than no seed at all.
 */
export async function importProductsCsv(
  csv: string,
  options: { preview?: boolean } = {},
): Promise<ProductImportResult> {
  const parsed = parseCsvRecords(csv, "products");
  const total = parsed.records.length;
  const summary = (errors: ImportError[], created = 0): ProductImportResult => {
    const rejectedRows = new Set(errors.filter((error) => error.row > 0).map((error) => error.row));
    return {
      created,
      errors,
      warnings: parsed.warnings,
      total,
      ready: Math.max(0, total - rejectedRows.size),
      rejected: rejectedRows.size,
      preview: options.preview === true,
    };
  };

  if (parsed.errors.length > 0) {
    return summary(parsed.errors);
  }

  const companies = await prisma.company.findMany({ select: { id: true, name: true, nameAr: true } });
  const companyByName = new Map<string, string>();
  for (const c of companies) {
    companyByName.set(c.name.trim().toLowerCase(), c.id);
    if (c.nameAr) companyByName.set(c.nameAr.trim().toLowerCase(), c.id);
  }

  const records = parsed.records.map((record) => {
    const key = (record.companyName || "").trim().toLowerCase();
    return { record, companyId: companyByName.get(key) };
  });

  const resolveErrors: ImportError[] = [];
  for (const { record, companyId } of records) {
    if (!companyId) {
      resolveErrors.push({
        row: Number(record.__row ?? 0),
        field: "companyName",
        message: `الشركة التابعة غير موجودة (${record.companyName}) — يجب أن تطابق اسم شركة قائمة في النظام`,
      });
    }
  }
  if (resolveErrors.length > 0) {
    return summary(resolveErrors);
  }

  const normalized = records.map(({ record, companyId }) => ({ ...record, companyId: companyId as string }));

  // The duplicate key is scoped per company, so the existing names have to be
  // gathered the same way or every row would look like a duplicate.
  // Archived rows keep their name for history but do not reserve it, matching
  // the partial unique index on active rows.
  const existing = await prisma.product.findMany({
    where: { isActive: true },
    select: { name: true, companyId: true },
  });
  // Same normalisation as the create endpoint, so an import cannot slip a
  // duplicate past the rule the UI enforces.
  const existingKeys = new Set(existing.map((p) => `${p.companyId}|${normalizeProductName(p.name)}`));

  const { valid, errors } = validateRecords("products", normalized, {
    existingKeys,
    passthroughKeys: ["companyId"],
  });
  // A preview stops here: the caller sees how many rows would land and why the
  // rest would not, without a single write.
  if (options.preview) {
    return summary(errors, 0);
  }
  if (errors.length > 0 || valid.length === 0) {
    return summary(errors);
  }

  // Each company needs a main warehouse before a product can be stocked, so
  // create any that are missing rather than failing the whole import.
  const companyIds = [...new Set(valid.map((r) => r.companyId as string))];
  const existingWarehouses = await prisma.warehouse.findMany({
    where: { companyId: { in: companyIds } },
    select: { id: true, companyId: true, isMain: true },
  });
  const hasMain = new Set(existingWarehouses.filter((w) => w.isMain).map((w) => w.companyId));
  const companyNameById = new Map(companies.map((c) => [c.id, c.nameAr || c.name]));
  const missing = companyIds
    .filter((id) => !hasMain.has(id))
    .map((id) =>
      prisma.warehouse.create({
        data: { companyId: id, name: companyNameById.get(id) ?? "المخزن الرئيسي", isMain: true },
      })
    );
  if (missing.length > 0) await prisma.$transaction(missing);

  // Map the fields explicitly rather than spreading the parsed row: the CSV
  // keys are only strings, and letting them through unchecked would push
  // unknown columns (and the __row marker) straight into the database.
  const rows = valid.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      name: String(r.name),
      companyId: String(r.companyId),
      productType: (r.productType === "SPARE_PART" ? "SPARE_PART" : "MACHINE") as
        | "MACHINE"
        | "SPARE_PART",
      description: typeof r.description === "string" && r.description !== "" ? r.description : null,
      sku: typeof r.sku === "string" && r.sku !== "" ? r.sku : null,
      brand: typeof r.brand === "string" && r.brand !== "" ? r.brand : null,
      purchasePrice: typeof r.purchasePrice === "number" ? r.purchasePrice : 0,
      wholesalePrice: typeof r.wholesalePrice === "number" ? r.wholesalePrice : 0,
      retailPrice: typeof r.retailPrice === "number" ? r.retailPrice : 0,
      isActive: true,
    };
  });

  return auditTransaction(
    async (tx) => {
      // Batched inserts: one round trip per chunk instead of one per row. A
      // full catalogue is a few hundred rows, which overruns the default 5s
      // interactive-transaction budget on a remote database.
      const CHUNK = 200;
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx.product.createMany({ data: rows.slice(i, i + CHUNK) });
      }

      const mainByCompany = new Map<string, string>(
        (
          await tx.warehouse.findMany({
            where: { companyId: { in: companyIds }, isMain: true },
            select: { id: true, companyId: true },
          })
        ).map((w) => [w.companyId, w.id])
      );

      // Scoped to the companies being imported. The duplicate check above
      // guarantees none of these (company, name) pairs existed beforehand, so
      // this returns exactly the rows just inserted and cannot pick up a
      // same-named product belonging to some other company.
      const inserted = await tx.product.findMany({
        where: { companyId: { in: companyIds }, name: { in: rows.map((r) => r.name) } },
        select: { id: true, name: true, companyId: true, purchasePrice: true },
      });

      const stockByKey = new Map(
        valid.map((row) => {
          const r = row as Record<string, unknown>;
          return [
            `${String(r.companyId)}|${String(r.name).trim().toLowerCase()}`,
            typeof r.stock === "number" ? Math.trunc(r.stock) : 0,
          ];
        })
      );

      const movements = inserted.flatMap((product) => {
        const warehouseId = mainByCompany.get(product.companyId);
        if (!warehouseId) return [];
        return [
          {
            warehouseId,
            productId: product.id,
            // Stock every imported row in the company's main warehouse so it
            // shows up in the inventory list. A missing quantity means zero —
            // an imported catalogue is not also an opening balance.
            quantity:
              stockByKey.get(`${product.companyId}|${product.name.trim().toLowerCase()}`) ?? 0,
          },
        ];
      });

      if (movements.length > 0) {
        await tx.warehouseInventory.createMany({ data: movements, skipDuplicates: true });
        // The quantity in the file is stock the company owns, so it gets the
        // same two things a typed opening quantity gets: a movement on the
        // item's card and its value on 1200. Without the entry the shelves and
        // the inventory account disagreed from the first import.
        const priceById = new Map(inserted.map((product) => [product.id, Number(product.purchasePrice ?? 0)]));
        const companyById = new Map(inserted.map((product) => [product.id, product.companyId]));
        const valued = movements.filter((row) => Number(row.quantity) > 0);
        if (valued.length > 0) {
          await tx.stockMovement.createMany({
            data: valued.map((row) => ({
              warehouseId: row.warehouseId,
              productId: row.productId,
              quantity: row.quantity,
              movementType: "OPENING_IN" as const,
              notes: "رصيد افتتاحي — استيراد أصناف",
            })),
          });
          const valueByCompany = new Map<string, number>();
          for (const row of valued) {
            const companyId = companyById.get(row.productId);
            if (!companyId) continue;
            const value = Math.round((priceById.get(row.productId) ?? 0) * Number(row.quantity) * 100) / 100;
            if (value <= 0) continue;
            valueByCompany.set(companyId, (valueByCompany.get(companyId) ?? 0) + value);
          }
          for (const [companyId, value] of valueByCompany) {
            const total = Math.round(value * 100) / 100;
            if (total <= 0) continue;
            const inventoryId = await resolveAccountId(tx, companyId, "INVENTORY");
            let openingAccount = await tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } });
            if (!openingAccount) {
              openingAccount = await tx.account.create({
                data: { companyId, code: "3900", name: "أرصدة افتتاحية", accountType: "EQUITY", isActive: true },
                select: { id: true },
              });
            }
            await postJournalEntry(tx, {
              companyId,
              date: new Date(),
              description: `أرصدة افتتاحية — استيراد أصناف (${valued.length} صنف بكمية)`,
              referenceType: "PRODUCT_OPENING_STOCK",
              referenceId: `import-${Date.now()}`,
              lines: [
                { accountId: inventoryId, debit: total, credit: 0 },
                { accountId: openingAccount.id, debit: 0, credit: total },
              ],
            });
          }
        }
      }

      return summary([], rows.length);
    },
    { timeout: 120_000, maxWait: 30_000 }
  );
}
