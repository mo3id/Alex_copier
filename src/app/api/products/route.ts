import { parseMinStock } from "@/lib/stock-level";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { orderByOf, resolveSort } from "@/lib/list-sort";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { auditTransaction } from "@/lib/audit";
import { duplicateProductMessage, findProductWithSameName } from "@/lib/product-uniqueness";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { crossCompanyResponse } from "@/lib/company-guard";

const PRODUCT_TYPES = ["MACHINE", "SPARE_PART"];

/** A row that cannot be created without losing money somewhere. */
class ProductOpeningError extends Error {}
const PRICE_FIELDS = ["purchasePrice", "wholesalePrice", "retailPrice"] as const;
const PRICE_TIER_KEYS = ["legacyCustomer", "newCustomer", "jumlaMachines", "jumlaParts", "sectori", "engineer"] as const;

function extractPrices(body: Record<string, unknown>): { values: Record<string, number | null> } | { error: NextResponse } {
  const values: Record<string, number | null> = {};
  for (const field of PRICE_FIELDS) {
    if (!(field in body)) continue;
    const raw = body[field];
    if (raw === null || raw === "") {
      values[field] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      return {
        error: NextResponse.json(
          { error: "الأسعار يجب أن تكون أرقامًا موجبة", code: "INVALID_PRICE" },
          { status: 400 },
        ),
      };
    }
    values[field] = value;
  }
  return { values };
}

function extractPricingTiers(body: Record<string, unknown>): Record<string, number | null> | null {
  const raw = body.pricingTiers;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("INVALID_PRICING_TIERS");
  }
  const tiers: Record<string, number | null> = {};
  for (const key of PRICE_TIER_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined || value === null || value === "") {
      tiers[key] = null;
      continue;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new Error("INVALID_PRICING_TIERS");
    }
    tiers[key] = numeric;
  }
  return tiers;
}

/** The columns the product list can be ordered by. */
const PRODUCT_SORT_FIELDS = ["name", "sku", "purchasePrice", "createdAt"] as const;

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("products");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const urlParams = new URL(request.url).searchParams;
    // `all=true` keeps its old meaning (everything). `archived` is the list's
    // switch: 0 = living rows, 1 = archived only, all = both.
    const archivedParam = (urlParams.get("archived") ?? "").trim();
    const includeInactive = urlParams.get("all") === "true" || archivedParam !== "";
    const tradeInOnly = urlParams.get("tradeIn") === "true";
    const requestedCompanyId = urlParams.get("companyId");
    const scopedCompanyId = companyScopeFilter(user as CompanyScopedActor, requestedCompanyId);
    const sort = resolveSort(urlParams, PRODUCT_SORT_FIELDS, { field: "name", dir: "asc" });
    const orderBy = orderByOf(sort, {
      name: { name: "asc" },
      sku: { sku: "asc" },
      purchasePrice: { purchasePrice: "asc" },
      createdAt: { createdAt: "desc" },
    });

    const products = await prisma.product.findMany({
      where: {
        ...(scopedCompanyId ? { companyId: scopedCompanyId } : {}),
        ...(archivedParam === "1"
          ? { isActive: false }
          : archivedParam === "all"
            ? {}
            : includeInactive
              ? {}
              : { isActive: true }),
        ...(tradeInOnly ? { isTradeIn: true } : {}),
      },
      include: { company: true },
      // The order travels with the request; only a column this list offers is
      // accepted, and the default stays alphabetical.
      orderBy: [orderBy, { id: "asc" }],
    });
    return NextResponse.json(products);
  } catch (error) {
    console.error("[products] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = (await requireAction("products", "add")) ?? (await requireAction("inventory", "add"));
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";    // The company this record belongs to is named by the client; refuse a
    // company this user may not act on before anything else is validated.
    const denied = crossCompanyResponse(actor, typeof body.companyId === "string" ? body.companyId : null);
    if (denied) return denied;


    if (!name) {
      return NextResponse.json({ error: "اسم المنتج مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    const tooLong = nameTooLong(name, "اسم المنتج");
    if (tooLong) return NextResponse.json(tooLong, { status: 400 });


    const productType = typeof body.productType === "string" ? body.productType : "";
    if (!PRODUCT_TYPES.includes(productType)) {
      return NextResponse.json(
        { error: "نوع المنتج غير صالح", code: "INVALID_PRODUCT_TYPE" },
        { status: 400 },
      );
    }

    const companyId = typeof body.companyId === "string" ? body.companyId : "";

    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    // The same rule the importer applies: one product name per company. A
    // second row with the same name splits the stock and the history.
    const duplicate = await findProductWithSameName(companyId, name);
    if (duplicate) {
      return NextResponse.json(
        { error: duplicateProductMessage(name), code: "DUPLICATE_PRODUCT_NAME", productId: duplicate.id },
        { status: 409 },
      );
    }

    const prices = extractPrices(body);
    if ("error" in prices) return prices.error;

    let pricingTiers: Record<string, number | null> | null = null;
    try {
      pricingTiers = extractPricingTiers(body);
    } catch {
      return NextResponse.json({ error: "قيم أسعار الشرائح غير صالحة", code: "INVALID_PRICING_TIERS" }, { status: 400 });
    }

    const minStock = parseMinStock(body.minStock, "minStock" in body);
    if (minStock === "invalid") {
      return NextResponse.json({ error: "الحد الأدنى للمخزون يجب أن يكون رقمًا لا يقل عن صفر", code: "INVALID_MIN_STOCK" }, { status: 400 });
    }

    const optionalText = (value: unknown): string | null =>
      typeof value === "string" && value.trim() !== "" ? value.trim() : null;

    const quantityValue = (() => {
      const value = body.quantity ?? body.initialQuantity ?? body.stockQuantity;
      if (value === undefined || value === null || value === "") return null;
      const numeric = Number(value);
      if (!Number.isInteger(numeric) || numeric < 0) {
        throw new Error("INVALID_QUANTITY");
      }
      return numeric;
    })();

    // An opening quantity is an opening entry, not a quiet side effect: the
    // screen asks first, and it never runs after the company has closed its
    // opening position — a second credit on 3900 would rewrite the opening
    // equity the accountant already approved.
    let openingStockValue = 0;
    if (quantityValue !== null && quantityValue > 0) {
      const unitCost = Number(prices.values.purchasePrice ?? 0);
      openingStockValue = Math.round(unitCost * quantityValue * 100) / 100;
      if (openingStockValue <= 0) {
        return NextResponse.json(
          {
            error: "الكمية الابتدائية محتاجة سعر شراء أكبر من صفر عشان تترحّل بقيمتها على حساب المخزون. اكتب سعر الشراء، أو سجّل الكمية من شاشة الأرصدة الافتتاحية بعد ما تحدد السعر.",
            code: "OPENING_STOCK_PRICE_REQUIRED",
          },
          { status: 400 },
        );
      }
      const [openingEntries, openingReversals] = await Promise.all([
        prisma.journalEntry.findMany({ where: { companyId, referenceType: "OPENING_BALANCE" }, select: { id: true } }),
        prisma.journalEntry.findMany({
          where: { companyId, referenceType: "OPENING_BALANCE_REVERSAL" },
          select: { referenceId: true },
        }),
      ]);
      const reversedOpeningIds = new Set(openingReversals.map((entry) => entry.referenceId ?? ""));
      const liveOpening = openingEntries.filter((entry) => !reversedOpeningIds.has(entry.id)).length;
      if (liveOpening > 0) {
        return NextResponse.json(
          {
            error:
              "الشركة دي سجّلت أرصدتها الافتتاحية بالفعل، فالكمية الابتدائية مش هتترحّل على «3900 أرصدة افتتاحية» ورا ظهر القيد المعتمد. سجّل الصنف بكمية صفر، وبعدها ضيف الكمية من شاشة الأرصدة الافتتاحية، أو سجّلها بفاتورة شراء.",
            code: "OPENING_ALREADY_POSTED",
          },
          { status: 409 },
        );
      }
      if (body.confirmOpeningStock !== true) {
        return NextResponse.json(
          {
            error: `الصنف هيتسجل بكمية ابتدائية ${quantityValue} × ${unitCost} = ${openingStockValue} ج.م.، وهتترحّل كرصيد افتتاحي: مدين حساب المخزون ودائن «3900 أرصدة افتتاحية». لازم تأكيد قبل الحفظ.`,
            code: "OPENING_STOCK_CONFIRMATION_REQUIRED",
            openingStock: { quantity: quantityValue, unitCost, value: openingStockValue },
          },
          { status: 409 },
        );
      }
    }

    const product = await auditTransaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          name,
          description: optionalText(body.description),
          productType,
          companyId,
          sku: optionalText(body.sku),
          gs1Code: optionalText(body.gs1Code),
          egsCode: optionalText(body.egsCode),
          isActive: body.isActive !== false,
          ...(minStock !== undefined ? { minStock } : {}),
          pricingTiers: pricingTiers && Object.values(pricingTiers).some((value) => value !== null && value !== undefined) ? pricingTiers : undefined,
          ...prices.values,
        },
        include: { company: true },
      });

      if (quantityValue !== null) {
        const warehouse = await tx.warehouse.findFirst({
          where: { companyId, isMain: true },
          orderBy: { createdAt: "asc" },
        });
        const targetWarehouse =
          warehouse ??
          (await tx.warehouse.create({
            data: {
              companyId,
              name: "المستودع الرئيسي",
              isMain: true,
            },
          }));

        await tx.warehouseInventory.upsert({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: created.id } },
          update: { quantity: quantityValue },
          create: { warehouseId: targetWarehouse.id, productId: created.id, quantity: quantityValue },
        });

        // A product created with no opening quantity has nothing to move, and a
        // zero line in the stock-movement log is noise the accountant has to
        // read past every time. Only a real opening quantity writes a movement.
        if (quantityValue > 0) {
          await tx.stockMovement.create({
            data: {
              warehouseId: targetWarehouse.id,
              productId: created.id,
              quantity: quantityValue,
              movementType: "OPENING_IN",
              notes: "رصيد افتتاحي من صفحة المنتجات",
            },
          });

          // The shelf and the books move together: an opening quantity is stock
          // the company owns, so it posts Dr 1200 inventory / Cr 3900 opening
          // balances at the purchase price. Before this the item showed on the
          // shelves while 1200 never heard about it, and every count disagreed
          // with the ledger.
          const unitCost = Number(created.purchasePrice ?? 0);
          const value = Math.round(unitCost * quantityValue * 100) / 100;
          if (value <= 0) {
            throw new ProductOpeningError(
              "الكمية الابتدائية محتاجة سعر شراء أكبر من صفر عشان تترحّل بقيمتها على حساب المخزون (1200). اكتب سعر الشراء، أو سجّل الكمية من شاشة الأرصدة الافتتاحية بعد ما تحدد السعر.",
            );
          }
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
            description: `رصيد افتتاحي صنف: ${created.name} — ${quantityValue} × ${unitCost}`,
            referenceType: "PRODUCT_OPENING_STOCK",
            referenceId: created.id,
            lines: [
              { accountId: inventoryId, debit: value, credit: 0 },
              { accountId: openingAccount.id, debit: 0, credit: value },
            ],
          });
        }
      }

      return created;
    });

    return NextResponse.json(product, { status: 201 });
  } catch (error) {
    if (error instanceof ProductOpeningError) {
      return NextResponse.json({ error: error.message, code: "OPENING_STOCK_PRICE_REQUIRED" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "INVALID_QUANTITY") {
      return NextResponse.json({ error: "الكمية يجب أن تكون عددًا صحيحًا غير سالب", code: "INVALID_QUANTITY" }, { status: 400 });
    }
    console.error("[products] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
