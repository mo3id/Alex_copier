import type { InventoryTx } from "./stock-movement-helper";
import { claimAudit, recordAudit } from "@/lib/audit";

/**
 * A returned item in a trade-in invoice. `value` is the PER-UNIT value, so a
 * line of 2 machines worth 500 each contributes 1000 to the invoice credit and
 * adds 2 units to the warehouse.
 */
export interface TradeInInput {
  productId?: string | null;
  name: string;
  brand?: string | null;
  condition?: string | null;
  quantity: number;
  value: number;
  serialNumber?: string | null;
  notes?: string | null;
}

export class TradeInValidationError extends Error {
  readonly code = "INVALID_TRADE_IN_ITEMS";
  constructor(message: string) {
    super(message);
    this.name = "TradeInValidationError";
  }
}

const text = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s || null;
};

/** Validate the order-level `tradeIns[]` payload coming from the invoice form. */
export function parseTradeIns(raw: unknown): TradeInInput[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (!Array.isArray(raw)) {
    throw new TradeInValidationError("بيانات أصناف الاستبدال غير صالحة");
  }
  return raw.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new TradeInValidationError(`بيانات الصنف المستبدل ${index + 1} غير صالحة`);
    }
    const r = entry as Record<string, unknown>;
    const productId = text(r.productId);
    const name = text(r.name) ?? "";
    const quantity = Number(r.quantity ?? 1);
    const value = Number(r.value ?? r.unitValue ?? 0);
    if (!productId && !name) throw new TradeInValidationError(`اسم الصنف المستبدل مطلوب في البند ${index + 1}`);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new TradeInValidationError(`كمية الصنف المستبدل غير صالحة في البند ${index + 1}`);
    }
    if (!Number.isFinite(value) || value < 0) {
      throw new TradeInValidationError(`قيمة الصنف المستبدل غير صالحة في البند ${index + 1}`);
    }
    return {
      productId,
      name,
      brand: text(r.brand),
      condition: text(r.condition),
      quantity,
      value,
      serialNumber: text(r.serialNumber),
      notes: text(r.notes),
    };
  });
}

/** Old invoices stored one returned product per received line. Keep reading it. */
export function legacyTradeIns(
  items: Array<{ tradeIn?: { name?: string; brand?: string; condition?: string; value?: number; serialNumber?: string } }>
): TradeInInput[] {
  return items
    .filter((item) => item.tradeIn && text(item.tradeIn.name) && Number(item.tradeIn.value) > 0)
    .map((item) => ({
      name: String(item.tradeIn!.name),
      brand: text(item.tradeIn!.brand),
      condition: text(item.tradeIn!.condition),
      quantity: 1,
      value: Number(item.tradeIn!.value),
      serialNumber: text(item.tradeIn!.serialNumber),
    }));
}

/** The invoice credit equals the total value of everything handed over. */
export function tradeInCreditTotal(items: TradeInInput[]): number {
  return Math.round(items.reduce((sum, item) => sum + item.quantity * item.value, 0) * 100) / 100;
}

interface CreateArgs {
  tx: InventoryTx;
  orderId: string;
  companyId: string;
  warehouseId: string;
  orderType: string;
  items: TradeInInput[];
}

/**
 * Create one real Product per returned line, receive its quantity into stock,
 * record a SALE_RETURN_IN movement tied to the invoice, and save the line on the
 * order. Returns the total credit so the caller can store `tradeInTotal`.
 */
export async function createTradeInItems({
  tx, orderId, companyId, warehouseId, orderType, items,
}: CreateArgs): Promise<number> {
  for (const item of items) {
    let targetProductId: string | null = null;
    let targetName = item.name;

    if (item.productId) {
      const existingProduct = await tx.product.findUnique({
        where: { id: item.productId },
        select: { id: true, name: true },
      });
      if (existingProduct) {
        targetProductId = existingProduct.id;
        targetName = existingProduct.name;
      }
    }

    if (!targetProductId) {
      const product = await tx.product.create({
        data: {
          name: item.name,
          productType: orderType === "MACHINE_SALE" ? "MACHINE" : "SPARE_PART",
          companyId,
          isTradeIn: true,
          tradeInValue: item.value,
          brand: item.brand,
          condition: item.condition,
          description: item.serialNumber ? `S/N: ${item.serialNumber}` : item.notes,
        },
      });
      targetProductId = product.id;
    }

    await tx.warehouseInventory.upsert({
      where: { warehouseId_productId: { warehouseId, productId: targetProductId } },
      update: { quantity: { increment: item.quantity } },
      create: { warehouseId, productId: targetProductId, quantity: item.quantity },
    });

    await tx.stockMovement.create({
      data: {
        warehouseId,
        productId: targetProductId,
        quantity: item.quantity,
        movementType: "SALE_RETURN_IN",
        referenceId: orderId,
        notes: `استبدال — ${targetName}${item.serialNumber ? ` — S/N: ${item.serialNumber}` : ""}`,
      },
    });

    await tx.tradeInItem.create({
      data: {
        salesOrderId: orderId,
        productId: targetProductId,
        quantity: item.quantity,
        unitValue: item.value,
        condition: item.condition,
        serialNumber: item.serialNumber,
        notes: item.notes,
      },
    });
  }
  return tradeInCreditTotal(items);
}

/**
 * Delete the returned-item rows and their Product rows when an invoice is
 * edited or cancelled. Stock is reversed separately from the movements tied to
 * the invoice (which already carry the real quantity).
 */
export async function removeTradeInItems(
  tx: InventoryTx,
  orderId: string,
  legacyProductIds: string[] = []
) {
  const rows = await tx.tradeInItem.findMany({
    where: { salesOrderId: orderId },
    select: { productId: true },
  });
  const productIds = [
    ...rows.map((row) => row.productId),
    ...legacyProductIds,
  ];
  await tx.tradeInItem.deleteMany({ where: { salesOrderId: orderId } });
  if (productIds.length === 0) return;

  const uniqueIds = [...new Set(productIds)];
  const [returns, movements, resaleItems] = await Promise.all([
    tx.returnTransaction?.findMany?.({
      where: { productId: { in: uniqueIds } },
      select: { id: true },
      take: 1,
    }) ?? [],
    tx.stockMovement?.findMany?.({
      where: { productId: { in: uniqueIds }, referenceId: { not: orderId } },
      select: { id: true },
      take: 1,
    }) ?? [],
    tx.salesOrderItem?.findMany?.({
      where: { tradeInProductId: { in: uniqueIds }, salesOrderId: { not: orderId } },
      select: { id: true },
      take: 1,
    }) ?? [],
  ]);

  const usedLater = returns.length > 0 || movements.length > 0 || resaleItems.length > 0;
  if (!usedLater) {
    // The device rows the invoice created are removed with it. That delete is a
    // side effect of cancelling or editing the invoice, so the log has to name
    // each one: a DELETE row with no id and no name leaves an auditor unable to
    // say which item went, and why.
    const doomed = await tx.product.findMany({
      where: { id: { in: uniqueIds }, isTradeIn: true },
      select: { id: true, name: true, sku: true, companyId: true, isActive: true, purchasePrice: true },
    });
    if (doomed.length > 0) {
      claimAudit("Product");
      await tx.product.deleteMany({ where: { id: { in: doomed.map((row) => row.id) }, isTradeIn: true } });
      for (const row of doomed) {
        await recordAudit(tx as never, {
          entity: "Product",
          entityId: row.id,
          action: "DELETE",
          before: row,
          after: {
            reason: "صنف استبدال اتحذف مع تعديل أو إلغاء الفاتورة اللي أنشأه",
            salesOrderId: orderId,
          },
        });
      }
    }
  }
}
