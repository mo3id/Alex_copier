import { parseMinStock } from "@/lib/stock-level";
import { formatNumberAr } from "@/lib/format-number";
import { withApiErrors, authFailure, deleteFailureResponse } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { auditTransaction, claimAudit, recordAudit } from "@/lib/audit";
import {
  duplicateProductMessage,
  findProductWithSameName,
  normalizeProductName,
} from "@/lib/product-uniqueness";
import { archivedBecauseUsedMessage, productUsage } from "@/lib/record-usage";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";

const PRODUCT_TYPES = ["MACHINE", "SPARE_PART"];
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

/** A quantity change the books cannot carry without a value behind it. */
class StockAdjustmentError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = (await requireAction("products", "edit")) ?? (await requireAction("inventory", "edit"));
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المنتج غير موجود", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المنتج يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const data: Record<string, unknown> = {};
    if ("name" in body) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "اسم المنتج مطلوب", code: "NAME_REQUIRED" }, { status: 400 });

    const tooLong = nameTooLong(name, "اسم المنتج");
    if (tooLong) return NextResponse.json(tooLong, { status: 400 });      }
      data.name = name;
    }
    if ("productType" in body) {
      if (!PRODUCT_TYPES.includes(body.productType)) {
        return NextResponse.json(
          { error: "نوع المنتج غير صالح", code: "INVALID_PRODUCT_TYPE" },
          { status: 400 },
        );
      }
      data.productType = body.productType;
    }
    if ("companyId" in body) {
      const companyId = typeof body.companyId === "string" ? body.companyId : "";
      const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }) : null;
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
      data.companyId = companyId;
    }
    // Renaming (or moving a product to another company) must not create a
    // second row with a name the target company already holds.
    const effectiveName = typeof data.name === "string" ? data.name : existing.name;
    const effectiveCompany = typeof data.companyId === "string" ? data.companyId : existing.companyId;
    const nameChanged = normalizeProductName(effectiveName) !== normalizeProductName(existing.name);
    const companyChanged = effectiveCompany !== existing.companyId;
    // Only a name (or company) change can create a duplicate. Editing the price
    // of a row that is already duplicated must stay possible, so it can be fixed.
    if (nameChanged || companyChanged) {
      const duplicate = await findProductWithSameName(effectiveCompany, effectiveName, id);
      if (duplicate) {
        return NextResponse.json(
          { error: duplicateProductMessage(effectiveName), code: "DUPLICATE_PRODUCT_NAME", productId: duplicate.id },
          { status: 409 },
        );
      }
    }

    for (const field of ["description", "sku", "gs1Code", "egsCode"] as const) {
      if (field in body) {
        const value = body[field];
        data[field] = typeof value === "string" && value.trim() !== "" ? value.trim() : null;
      }
    }
    if ("isActive" in body) data.isActive = body.isActive === true;
    // The edit screen's «نشط = لا» is the same archive as the list's button, and
    // it stranded the opening entry the same way. Refuse it while stock is on
    // hand, before anything is written.
    if (data.isActive === false && existing.isActive !== false) {
      const onHand = await stockOnHand(id);
      if (Math.abs(onHand) > 0.0005) {
        // The list's active/inactive toggle is the archive door most people
        // use, so this refusal has to reach the change log the same way the
        // delete one does: a refused archive nobody can find in the log is how
        // «ضغطت ومفيش أي أثر» starts.
        claimAudit("Product");
        await auditTransaction(async (tx) => {
          await recordAudit(tx, {
            entity: "Product",
            entityId: id,
            action: "DELETE_REFUSED",
            before: existing,
            after: { ...existing, refusalReason: stockBlocksArchiveMessage(existing.name, onHand), stockOnHand: onHand },
          });
        });
        return NextResponse.json(
          { error: stockBlocksArchiveMessage(existing.name, onHand), code: "PRODUCT_HAS_STOCK", stockOnHand: onHand },
          { status: 409 },
        );
      }
    }
    const minStock = parseMinStock(body.minStock, "minStock" in body);
    if (minStock === "invalid") {
      return NextResponse.json({ error: "الحد الأدنى للمخزون يجب أن يكون رقمًا لا يقل عن صفر", code: "INVALID_MIN_STOCK" }, { status: 400 });
    }
    if (minStock !== undefined) data.minStock = minStock;

    const prices = extractPrices(body);
    if ("error" in prices) return prices.error;
    Object.assign(data, prices.values);

    if ("pricingTiers" in body) {
      try {
        const tiers = extractPricingTiers(body);
        data.pricingTiers = tiers && Object.values(tiers).some((value) => value !== null && value !== undefined) ? tiers : undefined;
      } catch {
        return NextResponse.json({ error: "قيم أسعار الشرائح غير صالحة", code: "INVALID_PRICING_TIERS" }, { status: 400 });
      }
    }

    const quantityValue = (() => {
      if (!("quantity" in body) && !("initialQuantity" in body) && !("stockQuantity" in body)) return null;
      const value = body.quantity ?? body.initialQuantity ?? body.stockQuantity;
      if (value === undefined || value === null || value === "") return null;
      const numeric = Number(value);
      if (!Number.isInteger(numeric) || numeric < 0) {
        throw new Error("INVALID_QUANTITY");
      }
      return numeric;
    })();

    if (Object.keys(data).length === 0 && quantityValue === null) {
      return NextResponse.json({ error: "لا توجد بيانات للتحديث", code: "NO_CHANGES" }, { status: 400 });
    }

    const product = await auditTransaction(async (tx) => {
      const updated = await tx.product.update({
        where: { id },
        data,
        include: { company: true },
      });

      if (quantityValue !== null) {
        const warehouse = await tx.warehouse.findFirst({
          where: { companyId: updated.companyId, isMain: true },
          orderBy: { createdAt: "asc" },
        });
        const targetWarehouse =
          warehouse ??
          (await tx.warehouse.create({
            data: {
              companyId: updated.companyId,
              name: "المستودع الرئيسي",
              isMain: true,
            },
          }));

        const existingRow = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: updated.id } },
          select: { quantity: true },
        });
        const currentQuantity = Number(existingRow?.quantity ?? 0);
        // The screen types a balance, the ledger moves a difference: writing
        // the whole new quantity as a movement double-counted the stock, and
        // moving the shelf without an entry is stock with no book value (ت22).
        const delta = quantityValue - currentQuantity;
        if (delta !== 0) {
          const unitCost = Number(updated.purchasePrice ?? 0);
          const value = Math.round(Math.abs(delta) * unitCost * 100) / 100;
          if (unitCost <= 0 || value <= 0) {
            throw new StockAdjustmentError(
              "الكمية بتتغير على الرف وفي الدفاتر مع بعض، والصنف ده مالوش سعر تكلفة. اكتب سعر الشراء الأول عشان الفرق يتقيّم ويتسجل، أو سجّل الحركة من شاشة المخزون.",
              "STOCK_WITHOUT_VALUE",
            );
          }
          if (body.confirmStockAdjustment !== true) {
            throw new StockAdjustmentError(
              `تعديل الكمية من ${currentQuantity} لـ ${quantityValue} معناه تسوية مخزون بقيمة ${formatNumberAr(value)} ج.م. `
              + `(${delta > 0 ? "زيادة" : "نقص"} ${Math.abs(delta)} × ${unitCost}). `
              + `هتترحّل على حساب المخزون مقابل حساب تكلفة المبيعات كفرق جرد. لازم تأكيد قبل الحفظ.`,
              "STOCK_ADJUSTMENT_CONFIRMATION_REQUIRED",
            );
          }
          const inventoryId = await resolveAccountId(tx, updated.companyId, "INVENTORY");
          const cogsId = await resolveAccountId(tx, updated.companyId, "COGS");
          await postJournalEntry(tx, {
            companyId: updated.companyId,
            date: new Date(),
            description: `تسوية مخزون صنف: ${updated.name} — ${delta > 0 ? "زيادة" : "نقص"} ${Math.abs(delta)} × ${unitCost}`,
            referenceType: "STOCK_ADJUSTMENT",
            referenceId: updated.id,
            lines: delta > 0
              ? [
                  { accountId: inventoryId, debit: value, credit: 0 },
                  { accountId: cogsId, debit: 0, credit: value },
                ]
              : [
                  { accountId: cogsId, debit: value, credit: 0 },
                  { accountId: inventoryId, debit: 0, credit: value },
                ],
          });
        }

        await tx.warehouseInventory.upsert({
          where: { warehouseId_productId: { warehouseId: targetWarehouse.id, productId: updated.id } },
          update: { quantity: quantityValue },
          create: { warehouseId: targetWarehouse.id, productId: updated.id, quantity: quantityValue },
        });

        if (delta !== 0) {
          await tx.stockMovement.create({
            data: {
              warehouseId: targetWarehouse.id,
              productId: updated.id,
              quantity: Math.abs(delta),
              movementType: delta > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT",
              notes: `تسوية كمية من صفحة المنتجات — ${currentQuantity} ← ${quantityValue}`,
            },
          });
        }
      }

      return updated;
    });

    return NextResponse.json(product);
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_QUANTITY") {
      return NextResponse.json({ error: "الكمية يجب أن تكون عددًا صحيحًا غير سالب", code: "INVALID_QUANTITY" }, { status: 400 });
    }
    if (error instanceof StockAdjustmentError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[products] PUT failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

/**
 * How much of this product the warehouses still hold, at any warehouse.
 *
 * Archiving a product with stock left on the shelf is what left a 500 opening
 * entry in the journal for a product nobody could see or sell: the row left the
 * catalogue and the books kept the inventory. The archive is refused while stock
 * is on hand, and the message says how to clear it.
 */
async function stockOnHand(productId: string): Promise<number> {
  const rows = await prisma.warehouseInventory.findMany({
    where: { productId },
    select: { quantity: true },
  });
  const total = rows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
  return Math.round(total * 1000) / 1000;
}

function stockBlocksArchiveMessage(name: string, quantity: number): string {
  // The opening-balances screen has no sidebar entry of its own: it is the
  // button on «دليل الحسابات». Sending an accountant to a screen they cannot
  // find is the same as sending them nowhere.
  return `الصنف «${name}» عليه ${quantity} في المخزون وقيد رصيد افتتاحي في الدفاتر. الأرشفة مش هتمسح الاتنين، فالحفظ مرفوض: صفّر الكمية بتسوية مخزون (أو بيعها)، أو اعكس الرصيد الافتتاحي من «دليل الحسابات» ← زر «الأرصدة الافتتاحية»، وبعدها أرشف الصنف. الشرح الكامل: «الشروحات» ← «تسوية المخزون».`;
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = (await requireAction("products", "delete")) ?? (await requireAction("inventory", "delete"));
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    // A permanent delete asks the person to type the product's own name. A click
    // on the wrong row deleted a real product at 23:34 with nothing to catch it;
    // typing the name is the one check a mis-click cannot pass.
    const body = (await request.json().catch(() => null)) as { confirmName?: unknown; reason?: unknown } | null;
    const confirmName = typeof body?.confirmName === "string" ? body.confirmName.trim() : "";
    const deleteReason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المنتج غير موجود", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المنتج يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // The decision comes first and changes nothing. Emptying the zero rows here
    // used to run before the check, so a delete that was refused as «عليه حركة»
    // had already removed the product's empty stock rows — and left a DELETE row
    // in the log for a delete the user was told did not happen. The empty rows
    // are cleared inside the transaction below, where the product really goes.
    const onHand = await stockOnHand(id);
    const usageBefore = await productUsage(id);
    // Stock on an ACTIVE product is real stock: it cannot be archived or deleted
    // out from under its own inventory row. Stock on an ALREADY archived product
    // is the leftover the tester could not reach from any screen — the product is
    // out of the catalogue, so the row is not sellable stock, and the delete is
    // the one operation that can clear it. That delete is logged with the
    // quantity and the value it removed.
    const leftoverOnArchived = existing.isActive === false;
    if (Math.abs(onHand) > 0.0005 && !leftoverOnArchived) {
      claimAudit("Product");
      await auditTransaction(async (tx) => {
        await recordAudit(tx, {
          entity: "Product",
          entityId: id,
          action: "DELETE_REFUSED",
          before: existing,
          after: { ...existing, refusalReason: stockBlocksArchiveMessage(existing.name, onHand), stockOnHand: onHand },
        });
      });
      return NextResponse.json(
        { error: stockBlocksArchiveMessage(existing.name, onHand), code: "PRODUCT_HAS_STOCK", stockOnHand: onHand },
        { status: 409 },
      );
    }

    // Leftover stock on an archived product is the thing being cleared, not a
    // record holding it: counting it as "still in use" is what answered «هيتأرشف»
    // to a delete that was meant to clear it.
    const usage = leftoverOnArchived
      ? (() => {
          const details = usageBefore.details.filter((detail) => detail.key !== "stock");
          return { live: details.reduce((sum, detail) => sum + detail.count, 0), details };
        })()
      : usageBefore;
    if (usage.live > 0) {
      // Soft-disable instead: history must stay intact for reports. Archived
      // rows are excluded from the name-uniqueness rule, so the name is free.
      // The refusal is written to the change log: a delete that quietly turned
      // into something else is how «ضغطت حذف ومفيش أي رسالة» happened.
      claimAudit("Product");
      await auditTransaction(async (tx) => {
        await tx.product.update({ where: { id }, data: { isActive: false } });
        await recordAudit(tx, {
          entity: "Product",
          entityId: id,
          action: "DELETE_REFUSED",
          before: existing,
          after: {
            ...existing,
            isActive: false,
            refusalReason: archivedBecauseUsedMessage("المنتج", usage),
            usage: usage.details,
          },
        });
      });
      const linked = usage.details
        .filter((detail) => detail.count > 0)
        .map((detail) => `${detail.label}: ${detail.count}`)
        .join("، ");
      return NextResponse.json(
        {
          message: `الصنف «${existing.name}» مش بيتحذف لأن عليه حركة مسجلة${linked ? ` (${linked})` : ""} — اتحفظ كمؤرشف بدل الحذف: مش هيظهر في قوائم البيع والشراء، وبياناته التاريخية باقية في الكشوف والسجل. لو محتاج ترجّعه فعّله من «تعديل» (نشط = نعم).`,
          archived: true,
          code: "PRODUCT_ARCHIVED",
          usage: usage.details,
        },
        { status: 200 },
      );
    }

    // The row really goes from here, so the name has to be typed first.
    if (confirmName !== existing.name.trim()) {
      return NextResponse.json(
        {
          error: `الحذف النهائي محتاج تأكيد: اكتب اسم الصنف «${existing.name}» بالحرف في خانة التأكيد. مفيش حاجة اتحذفت.`,
          code: "PRODUCT_DELETE_NAME_REQUIRED",
        },
        { status: 400 },
      );
    }

    // Nothing live points here, so the row really goes. What is cleared first is
    // only what carries no effect: movement history of an empty balance, stock
    // rows at zero, spare-part compatibilities and replacement links. Anything
    // with an effect was counted above and kept the product archived instead.
    // claimAudit turns OFF the automatic audit row for this entity, so this
    // explicit one is the only record the delete leaves. Writing it only when
    // stock went with the product lost the row entirely for a product with no
    // stock — the product that was deleted by mistake at 23:34 left no data
    // anywhere and could not be restored from the log. Every product delete is
    // logged now, with its whole row.
    claimAudit("Product");
    await auditTransaction(async (tx) => {
      await recordAudit(tx, {
        entity: "Product",
        entityId: id,
        action: "DELETE",
        before: existing,
        after: {
          ...existing,
          ...(Math.abs(onHand) > 0.0005
            ? { stockRemoved: onHand, reason: deleteReason || "حذف صنف مؤرشف — تصفية رصيد مخزون بلا صنف في القائمة" }
            : { reason: deleteReason || "حذف نهائي من شاشة المنتجات" }),
        },
      });
      await tx.stockMovement.deleteMany({ where: { productId: id } });
      await tx.warehouseInventory.deleteMany({ where: { productId: id } });
      await tx.sparePartCompatibility.deleteMany({
        where: { OR: [{ sparePartId: id }, { machineModelId: id }] },
      });
      await tx.machineReplacement.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
    });
    return NextResponse.json({ message: "تم حذف المنتج", archived: false });
  } catch (error) {
    return deleteFailureResponse(error);
  }
}

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireAction("products", "view");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }
  const { id } = await params;
  // One answer for "what still references this product", so the confirm dialog
  // and the refusal that follows it can never disagree.
  const usage = await productUsage(id);
  return NextResponse.json({
    referenced: usage.live > 0,
    usage: usage.details,
    ...Object.fromEntries(usage.details.map((detail) => [detail.key, detail.count])),
  });
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// Deleting reverses stock, vouchers and the ledger; the default function limit
// kills that mid-way and the screen gets no answer at all.
export const maxDuration = 60;
