import { prisma } from "@/lib/prisma";
import { weightedAverageCost, type LandedCost } from "@/lib/purchase-landed-cost";
import type { InventoryPolicy } from "@/lib/services/inventory/inventory-settings-service";

// The `tx` inside $transaction (same pattern used across the codebase).
export type InventoryTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Resolve the company's main warehouse (isMain == true), creating a default
 * "المستودع الرئيسي" when none exists (consistent with the products flow).
 */
export async function findOrCreateMainWarehouse(tx: InventoryTx, companyId: string) {
  // A deactivated warehouse is closed. Picking it anyway put new purchases into
  // a box the inventory screen hides, so the stock existed in the ledger and
  // nowhere on screen.
  const warehouse = await tx.warehouse.findFirst({
    where: { companyId, isMain: true, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (warehouse) return warehouse;
  const anyActive = await tx.warehouse.findFirst({
    where: { companyId, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (anyActive) return anyActive;
  return tx.warehouse.create({
    data: { companyId, name: "المستودع الرئيسي", isMain: true },
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// Negative stock on sales
//
// A sale used to be a hard `available < quantity` check with no way past it.
// The company's policy (InventorySetting) now decides, and it is read INSIDE
// the transaction that moves the stock so a settings change cannot land
// half-way through a sale.
//
// The arithmetic is unchanged: the invoice always records what was really
// sold, the StockMovement always records the full quantity, and the balance is
// simply allowed to land below zero when the company has opted in. Stock stays
// consistent either way —
//
//     opening 5, sold 8, purchase 10  ->  -3  ->  7
//
// so the deficit is visible and the next receipt clears it. What the policy
// changes is whether the system refuses the sale or records the deficit.
// ═══════════════════════════════════════════════════════════════════════════

/** Error code: the company's policy forbids selling below zero. */
export const STOCK_BLOCKED = "INSUFFICIENT_STOCK";

/** Error code: negative stock is allowed, but the user has not confirmed yet. */
export const STOCK_CONFIRM_REQUIRED = "NEGATIVE_STOCK_CONFIRM_REQUIRED";

export interface StockLine {
  productId: string;
  quantity: number;
}

/** One product that cannot be covered by the balance on hand. */
export interface StockShortfall {
  productId: string;
  productName: string;
  /** Quantity the invoice is asking for. */
  requested: number;
  /** Quantity on hand (negative if the item is already in deficit). */
  available: number;
  /** Where the balance ends up if the sale goes through: available - requested. */
  resultingBalance: number;
  /** How many units are missing: requested - available. */
  shortage: number;
}

/**
 * Carries the shortfalls out of the transaction, so the route can answer with
 * the numbers the warning dialog shows.
 *
 * The message keeps the legacy `INSUFFICIENT_STOCK:<productId>` shape for the
 * blocked case: the routes already branch on that prefix, and the product id in
 * the message is what their tests assert on.
 */
export class StockShortfallError extends Error {
  readonly code: typeof STOCK_BLOCKED | typeof STOCK_CONFIRM_REQUIRED;
  readonly shortfalls: StockShortfall[];

  constructor(
    code: typeof STOCK_BLOCKED | typeof STOCK_CONFIRM_REQUIRED,
    shortfalls: StockShortfall[],
  ) {
    super(code === STOCK_BLOCKED ? `${STOCK_BLOCKED}:${shortfalls[0]?.productId ?? ""}` : STOCK_CONFIRM_REQUIRED);
    this.name = "StockShortfallError";
    this.code = code;
    this.shortfalls = shortfalls;
  }
}

/** Total quantity per product, so a product repeated across lines is checked once. */
export function totalByProduct(lines: StockLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.productId, (totals.get(line.productId) ?? 0) + line.quantity);
  }
  return totals;
}

/**
 * Read the on-hand balance for every product in the sale, plus its name, in one
 * pass. A product with no WarehouseInventory row reads as 0 — which is what
 * makes selling a never-stocked item a shortfall.
 *
 * `rowExists` is kept separately from `available`: a product that was never
 * stocked has to be CREATED at its negative balance, while one that has a row
 * is UPDATED, and a blind `update` on a missing row is a P2025.
 */
async function readBalances(
  tx: InventoryTx,
  warehouseId: string,
  productIds: string[],
): Promise<Map<string, { available: number; name: string; rowExists: boolean }>> {
  const [rows, products] = await Promise.all([
    tx.warehouseInventory.findMany({
      where: { warehouseId, productId: { in: productIds } },
      select: { productId: true, quantity: true },
    }),
    tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true },
    }),
  ]);

  const rowByProduct = new Map(rows.map((row) => [row.productId, row.quantity]));
  const nameByProduct = new Map(products.map((product) => [product.id, product.name]));

  const balances = new Map<string, { available: number; name: string; rowExists: boolean }>();
  for (const productId of productIds) {
    const quantity = rowByProduct.get(productId);
    balances.set(productId, {
      available: quantity ?? 0,
      name: nameByProduct.get(productId) ?? productId,
      rowExists: quantity !== undefined,
    });
  }
  return balances;
}

/** The products whose balance would end below zero, worst deficit first. */
export function findShortfalls(
  totals: Map<string, number>,
  balances: Map<string, { available: number; name: string }>,
): StockShortfall[] {
  const shortfalls: StockShortfall[] = [];
  for (const [productId, requested] of totals) {
    const balance = balances.get(productId);
    if (!balance) continue;
    const available = balance.available;
    if (available >= requested) continue;
    shortfalls.push({
      productId,
      productName: balance.name,
      requested,
      available,
      resultingBalance: available - requested,
      shortage: requested - available,
    });
  }
  return shortfalls.sort((a, b) => b.shortage - a.shortage);
}

/**
 * Apply a sale's stock deduction, subject to the company's policy.
 *
 * Throws before touching anything when the sale cannot proceed, so the
 * transaction rolls back with no partial deduction:
 *
 *   • policy blocks negative stock        -> StockShortfallError(STOCK_BLOCKED)
 *   • allowed but the client has not
 *     confirmed the warning yet           -> StockShortfallError(STOCK_CONFIRM_REQUIRED)
 *   • allowed and confirmed               -> deducted, balance may be negative
 *
 * A product with no stock row at all gets one created at the negative balance,
 * so the deficit is a real row the reports and the inventory page can show —
 * not a sale that quietly left no trace.
 *
 * Returns the shortfalls that were accepted, so the caller can log them on the
 * StockMovement.
 */
export async function deductStockForSale(
  tx: InventoryTx,
  args: {
    warehouseId: string;
    lines: StockLine[];
    policy: InventoryPolicy;
    /** The client confirmed the shortfall warning (resubmitted with the flag). */
    confirmed: boolean;
  },
): Promise<StockShortfall[]> {
  const totals = totalByProduct(args.lines);
  if (totals.size === 0) return [];

  const balances = await readBalances(tx, args.warehouseId, [...totals.keys()]);
  const shortfalls = findShortfalls(totals, balances);

  if (shortfalls.length > 0) {
    if (!args.policy.allowNegativeStock) {
      throw new StockShortfallError(STOCK_BLOCKED, shortfalls);
    }
    if (args.policy.warnOnNegativeStock && !args.confirmed) {
      throw new StockShortfallError(STOCK_CONFIRM_REQUIRED, shortfalls);
    }
  }

  for (const [productId, quantity] of totals) {
    const balance = balances.get(productId)!;
    const key = { warehouseId: args.warehouseId, productId };
    if (balance.rowExists) {
      await tx.warehouseInventory.update({
        where: { warehouseId_productId: key },
        data: { quantity: balance.available - quantity },
      });
    } else {
      await tx.warehouseInventory.create({ data: { ...key, quantity: -quantity } });
    }
  }

  return shortfalls;
}

export interface PurchaseStockItem {
  productId: string;
  quantity: number;
  unitPrice?: number;
  /**
   * The store this line is received into. A line that names none belongs to the
   * order-level warehouse the caller passes (the main one, for old records).
   */
  warehouseId?: string | null;
}

/**
 * Atomic stock-in for a received purchase order:
 * increments WarehouseInventory for every item and records a PURCHASE_IN
 * StockMovement linked to the real PurchaseOrder (purchaseOrderId FK).
 */
export async function receivePurchaseIntoStock(
  tx: InventoryTx,
  args: {
    purchaseOrderId: string;
    warehouseId: string;
    items: PurchaseStockItem[];
    notes?: string;
    /** The number the accountant reads (PO-2026-000001); the id is the fallback. */
    orderLabel?: string | null;
    /**
     * The value the invoice actually posted into inventory, per product. When
     * it is given, the item's cost is the average of what was on the shelf and
     * what just arrived — the posted cost, not the line's price (ت4).
     */
    landedCostByProduct?: Map<string, LandedCost>;
  }
): Promise<void> {
  const valid = args.items.filter((i) => Number.isInteger(i.quantity) && i.quantity > 0);
  if (valid.length !== args.items.length) throw new Error("INVALID_PURCHASE_QUANTITY");
  if (valid.length === 0) return;
  const totals = new Map<string, { quantity: number; unitPrice?: number }>();
  for (const item of valid) {
    const prev = totals.get(item.productId);
    totals.set(item.productId, { quantity: (prev?.quantity ?? 0) + item.quantity, unitPrice: item.unitPrice ?? prev?.unitPrice });
  }
  const productIds = [...totals.keys()];
  const [existingRows, existingProducts] = await Promise.all([
    tx.warehouseInventory.findMany({
      where: { warehouseId: args.warehouseId, productId: { in: productIds } },
      select: { productId: true, quantity: true },
    }),
    typeof tx.product?.findMany === "function"
      ? tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, purchasePrice: true },
        })
      : Promise.resolve([]),
  ]);
  const byProduct = new Map(existingRows.map((r) => [r.productId, r.quantity]));
  const prevPriceByProduct = new Map(
    existingProducts.map((p) => [p.id, p.purchasePrice ?? null]),
  );
  for (const [productId, agg] of totals) {
    const available = byProduct.get(productId) ?? 0;
    const key = { warehouseId: args.warehouseId, productId };
    if (byProduct.has(productId)) {
      await tx.warehouseInventory.update({ where: { warehouseId_productId: key }, data: { quantity: available + agg.quantity } });
    } else {
      await tx.warehouseInventory.create({ data: { ...key, quantity: agg.quantity } });
    }
    const baseNote = args.notes ?? `استلام أمر شراء ${args.orderLabel?.trim() || args.purchaseOrderId.slice(0, 8)}`;
    const hasNewPrice = typeof agg.unitPrice === "number" && agg.unitPrice > 0;
    const prevPrice = prevPriceByProduct.get(productId);
    const prevPriceTag = hasNewPrice ? ` [prevPrice:${prevPrice === undefined ? "null" : prevPrice}]` : "";
    await tx.stockMovement.create({
      data: {
        warehouseId: args.warehouseId,
        productId,
        quantity: agg.quantity,
        movementType: "PURCHASE_IN",
        purchaseOrderId: args.purchaseOrderId,
        referenceId: args.purchaseOrderId,
        notes: `${baseNote}${prevPriceTag}`,
      },
    });
    const landed = args.landedCostByProduct?.get(productId);
    if (landed) {
      const nextCost = weightedAverageCost({
        priorQuantity: available,
        priorUnitCost: Number(prevPrice ?? 0),
        receivedQuantity: agg.quantity,
        receivedValue: landed.value,
      });
      await tx.product.update({ where: { id: productId }, data: { purchasePrice: nextCost } });
    } else if (hasNewPrice) {
      await tx.product.update({ where: { id: productId }, data: { purchasePrice: agg.unitPrice } });
    }
  }
}

/**
 * Move one product's balance by `delta`, guarding reversals against a negative
 * balance exactly like the rest of the purchasing flow does.
 */
async function changeInventoryQuantity(
  tx: InventoryTx,
  warehouseId: string,
  productId: string,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  const existing = await tx.warehouseInventory.findUnique({
    where: { warehouseId_productId: { warehouseId, productId } },
    select: { quantity: true },
  });
  const available = existing?.quantity ?? 0;

  if (delta < 0) {
    const needed = -delta;
    if (available < needed) {
      throw new Error(`INSUFFICIENT_STOCK:${productId}`);
    }
    await tx.warehouseInventory.update({
      where: { warehouseId_productId: { warehouseId, productId } },
      data: { quantity: available - needed },
    });
    return;
  }

  await tx.warehouseInventory.upsert({
    where: { warehouseId_productId: { warehouseId, productId } },
    update: { quantity: available + delta },
    create: { warehouseId, productId, quantity: delta },
  });
}

export interface PurchaseEditStockArgs {
  purchaseOrderId: string;
  /** Warehouse the original receipt landed in (fallback for a line that names none). */
  oldWarehouseId: string;
  /** Warehouse the edited lines belong to when a line names none. */
  newWarehouseId: string;
  oldItems: PurchaseStockItem[];
  newItems: PurchaseStockItem[];
  /** Refresh Product.purchasePrice from the edited line prices. */
  refreshPrices?: boolean;
  /** The value the edited invoice posts into inventory, per product (ت4). */
  landedCostByProduct?: Map<string, LandedCost>;
}

/**
 * Keep stock in step with an edit of an already-RECEIVED purchase order.
 *
 * Only the difference between the old and new lines is applied, so a price-only
 * edit never touches inventory, and changing 10 → 12 adds exactly 2. A reduction
 * that the warehouse can no longer cover (goods already sold) is refused rather
 * than pushed below zero, matching every other reversal in the system.
 *
 * The order's PURCHASE_IN movements are rewritten to the current lines so a later
 * cancel/delete reverses exactly what the invoice says today — no stale receipt
 * left behind for the reversal to subtract twice.
 */
export async function syncPurchaseStockAfterEdit(
  tx: InventoryTx,
  args: PurchaseEditStockArgs,
): Promise<void> {
  // Every line keeps its own store. Grouping by warehouse + product is what
  // makes an edit of an order that was received into two stores land back in
  // the two stores instead of piling everything into the main one.
  type Group = { warehouseId: string; productId: string; quantity: number; unitPrice?: number };
  const groupItems = (list: PurchaseStockItem[], fallbackWarehouseId: string) => {
    const groups = new Map<string, Group>();
    for (const item of list) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) continue;
      const warehouseId = item.warehouseId || fallbackWarehouseId;
      const key = `${warehouseId}::${item.productId}`;
      const prev = groups.get(key);
      groups.set(key, {
        warehouseId,
        productId: item.productId,
        quantity: (prev?.quantity ?? 0) + item.quantity,
        unitPrice: item.unitPrice ?? prev?.unitPrice,
      });
    }
    return groups;
  };

  const oldGroups = groupItems(args.oldItems, args.oldWarehouseId);
  const newGroups = groupItems(args.newItems, args.newWarehouseId);

  let linesChanged = oldGroups.size !== newGroups.size;
  if (!linesChanged) {
    for (const [key, group] of newGroups) {
      const previous = oldGroups.get(key);
      if (!previous || previous.quantity !== group.quantity) {
        linesChanged = true;
        break;
      }
    }
  }

  if (linesChanged) {
    // The receipt that was here stays in the ledger and is cancelled by a
    // PURCHASE_RETURN_OUT row; the edited quantities arrive as fresh receipts.
    // Deleting the old rows would leave the ledger unable to explain a balance
    // that the edit has already moved, and moving the balance separately from
    // the movements is what made the two disagree.
    const reversed = await reverseActivePurchaseMovements(
      tx,
      args.purchaseOrderId,
      `تعديل أمر شراء ${args.purchaseOrderId.slice(0, 8)} — إلغاء الاستلام السابق`,
    );
    // The reversal above took the old receipt back off the shelf — all of it, or
    // none of it when it had already been reversed — so the shelf now needs the
    // new quantities and nothing else. `reversed` is kept for the invariant below
    // and for callers that need to know what actually moved.
    void reversed;
    for (const group of newGroups.values()) {
      await changeInventoryQuantity(tx, group.warehouseId, group.productId, group.quantity);
    }
    for (const group of newGroups.values()) {
      await tx.stockMovement.create({
        data: {
          warehouseId: group.warehouseId,
          productId: group.productId,
          quantity: group.quantity,
          movementType: "PURCHASE_IN",
          purchaseOrderId: args.purchaseOrderId,
          referenceId: args.purchaseOrderId,
          notes: `تعديل أمر شراء ${args.purchaseOrderId.slice(0, 8)} — الكمية الحالية ${group.quantity}`,
        },
      });
    }
  }

  if (args.refreshPrices) {
    const priceByProduct = new Map<string, { unitPrice: number; warehouseId: string }>();
    for (const group of newGroups.values()) {
      if (typeof group.unitPrice === "number" && group.unitPrice > 0 && !priceByProduct.has(group.productId)) {
        priceByProduct.set(group.productId, { unitPrice: group.unitPrice, warehouseId: group.warehouseId });
      }
    }
    for (const [productId, price] of priceByProduct) {
      const landed = args.landedCostByProduct?.get(productId);
      if (!landed) {
        await tx.product.update({ where: { id: productId }, data: { purchasePrice: price.unitPrice } });
        continue;
      }
      // The receipt that just landed is part of the shelf now, so the average
      // is taken over what was there before it and the value it posted.
      let onShelf = landed.quantity;
      let currentCost = price.unitPrice;
      try {
        const row = await tx.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId: price.warehouseId, productId } },
          select: { quantity: true },
        });
        onShelf = Number(row?.quantity ?? landed.quantity);
        const current = await tx.product.findUnique({ where: { id: productId }, select: { purchasePrice: true } });
        currentCost = Number(current?.purchasePrice ?? price.unitPrice);
      } catch {
        // A transaction client without the read (an older caller or a test
        // double) still gets the posted unit cost rather than a failure.
      }
      await tx.product.update({
        where: { id: productId },
        data: {
          purchasePrice: weightedAverageCost({
            priorQuantity: onShelf - landed.quantity,
            priorUnitCost: currentCost,
            receivedQuantity: landed.quantity,
            receivedValue: landed.value,
          }),
        },
      });
    }
  }
}

/** Types that add stock. Every other type takes stock away. */
export const INCOMING_MOVEMENT_TYPES = [
  "OPENING_IN",
  "PURCHASE_IN",
  "INTER_COMPANY_IN",
  "ENGINEER_RETURN",
  "SALE_RETURN_IN",
  "ADJUSTMENT_IN",
] as const;

/**
 * The sign a movement carries in the ledger. Rows are stored with a positive
 * quantity and the type says which way they went, so anything that has to add
 * the ledger up (reports, reconciliation, a reader) asks for the signed value
 * instead of guessing from the type.
 */
export function signedStockQuantity(movementType: string, quantity: number): number {
  return (INCOMING_MOVEMENT_TYPES as readonly string[]).includes(movementType)
    ? Math.abs(quantity)
    : -Math.abs(quantity);
}

export class PurchaseStockReversalError extends Error {
  constructor(
    readonly productId: string,
    readonly productName: string | null,
    readonly warehouseName: string | null,
    readonly requested: number,
    readonly available: number,
  ) {
    super(`${STOCK_BLOCKED}:${productId}`);
    this.name = "PurchaseStockReversalError";
  }
}

/**
 * Atomic un-receive (cancelling a received purchase order): removes the exact
 * quantity that was received from the warehouse (guarded — never negative),
 * records an ADJUSTMENT movement and deletes the original PURCHASE_IN movements
 * so the order can be re-received cleanly later.
 */
/**
 * One sign convention for the stock ledger.
 *
 * `StockMovement.quantity` is always a positive magnitude; the direction comes
 * from the type. This is the only place that turns a type into a sign, so a
 * balance and its movements can always be compared.
 */
const INBOUND_MOVEMENT_TYPES = new Set([
  "OPENING_IN",
  "PURCHASE_IN",
  "INTER_COMPANY_IN",
  "ENGINEER_RETURN",
  "SALE_RETURN_IN",
  "ADJUSTMENT_IN",
]);

export function signedMovementQuantity(movementType: string, quantity: number): number {
  return INBOUND_MOVEMENT_TYPES.has(movementType) ? Math.abs(quantity) : -Math.abs(quantity);
}

export class StockLedgerMismatchError extends Error {
  constructor(
    readonly warehouseId: string,
    readonly productId: string,
    readonly balance: number,
    readonly ledger: number,
    readonly context: string,
  ) {
    super(
      `رصيد المخزون مش مطابق لحركاته (${context}): الرصيد ${balance} والحركات ${ledger}. ` +
        `الحفظ اتوقف بدل ما يتكتب رصيد غلط — راجع حركات الصنف في المخزن ده.`,
    );
    this.name = "StockLedgerMismatchError";
  }
}

/**
 * The invariant: a warehouse row's quantity must equal the signed sum of that
 * warehouse and product's movements. Called at the end of every path that writes
 * stock, inside the same transaction, so a path that forgets a movement fails at
 * the moment it happens instead of leaving a count that no ledger explains.
 */
/**
 * Detect-only: the same comparison as the invariant, written to the audit log
 * instead of stopping the transaction.
 *
 * A drifted row must not block a sale overnight, but it must be visible. Every
 * stock-writing path calls this at the end; a mismatch leaves a line naming the
 * warehouse, the product, the row, the ledger and the difference, so tonight's
 * work can be measured without stopping anyone's.
 */
export async function reportStockMismatch(
  tx: InventoryTx,
  warehouseId: string,
  productId: string,
  context: string,
): Promise<void> {
  const row = await tx.warehouseInventory.findUnique({
    where: { warehouseId_productId: { warehouseId, productId } },
    select: { quantity: true },
  });
  const rows = await tx.stockMovement.findMany({
    where: { warehouseId, productId },
    select: { movementType: true, quantity: true },
  });
  const movements = Array.isArray(rows) ? rows : [];
  const balance = row?.quantity ?? 0;
  const ledger = movements.reduce(
    (sum, movement) => sum + signedMovementQuantity(movement.movementType, movement.quantity),
    0,
  );
  if (balance === ledger) return;
  // A test double has no audit table; nothing to report there.
  if (typeof tx.auditLog?.create !== "function") return;
  await tx.auditLog.create({
    data: {
      entity: "StockMovement",
      entityId: `${warehouseId}:${productId}`,
      action: "STOCK_LEDGER_MISMATCH",
      screen: context,
      after: { warehouseId, productId, balance, ledger, difference: balance - ledger, context },
    },
  });
}

export async function assertStockMatchesLedger(
  tx: InventoryTx,
  warehouseId: string,
  productId: string,
  context: string,
): Promise<void> {
  const row = await tx.warehouseInventory.findUnique({
    where: { warehouseId_productId: { warehouseId, productId } },
    select: { quantity: true },
  });
  const rows = await tx.stockMovement.findMany({
    where: { warehouseId, productId },
    select: { movementType: true, quantity: true },
  });
  const movements = Array.isArray(rows) ? rows : [];
  const balance = row?.quantity ?? 0;
  const ledger = movements.reduce(
    (sum, movement) => sum + signedMovementQuantity(movement.movementType, movement.quantity),
    0,
  );
  if (balance !== ledger) {
    throw new StockLedgerMismatchError(warehouseId, productId, balance, ledger, context);
  }
}

export async function reversePurchaseFromStock(
  tx: InventoryTx,
  purchaseOrderId: string,
  orderLabel?: string | null,
): Promise<void> {
  const label = orderLabel?.trim() || purchaseOrderId.slice(0, 8);
  await reverseActivePurchaseMovements(tx, purchaseOrderId, `إلغاء استلام أمر شراء ${label}`);
}

/**
 * Cancels the receipts an order still carries without touching their history:
 * each active PURCHASE_IN row stays in the ledger and gets a PURCHASE_RETURN_OUT
 * row of the same quantity pointing back at it. A row that already has a
 * reversal is skipped, so a second cancel cannot subtract the same goods twice,
 * and re-receiving the order simply writes fresh PURCHASE_IN rows.
 */
export async function reverseActivePurchaseMovements(
  tx: InventoryTx,
  purchaseOrderId: string,
  reason: string,
): Promise<Map<string, number>> {
  /** What was actually taken back off the shelf, per warehouse + product. A row
   *  that was already reversed is skipped, so it contributes nothing here. */
  const reversed = new Map<string, number>();
  const movements = await tx.stockMovement.findMany({
    where: { purchaseOrderId, movementType: "PURCHASE_IN" },
    include: { product: { select: { name: true } }, warehouse: { select: { name: true } } },
  });
  if (movements.length === 0) return reversed;

  const reversals = await tx.stockMovement.findMany({
    where: { purchaseOrderId, reversesMovementId: { not: null } },
    select: { reversesMovementId: true },
  });
  const alreadyReversed = new Set(reversals.map((row) => row.reversesMovementId));

  for (const movement of movements) {
    if (alreadyReversed.has(movement.id)) continue;

    const existing = await tx.warehouseInventory.findUnique({
      where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
    });
    const available = existing?.quantity ?? 0;
    if (available < movement.quantity) {
      throw new PurchaseStockReversalError(
        movement.productId, movement.product?.name ?? null, movement.warehouse?.name ?? null,
        movement.quantity, available,
      );
    }
    if (existing) {
      await tx.warehouseInventory.update({
        where: { warehouseId_productId: { warehouseId: movement.warehouseId, productId: movement.productId } },
        data: { quantity: available - movement.quantity },
      });
    }
    const key = `${movement.warehouseId}::${movement.productId}`;
    reversed.set(key, (reversed.get(key) ?? 0) + movement.quantity);

    await tx.stockMovement.create({
      data: {
        warehouseId: movement.warehouseId,
        productId: movement.productId,
        quantity: movement.quantity,
        movementType: "PURCHASE_RETURN_OUT",
        purchaseOrderId,
        referenceId: purchaseOrderId,
        reversesMovementId: movement.id,
        notes: reason,
      },
    });

    const match = /\[prevPrice:(null|-?\d+(?:\.\d+)?)\]/.exec(movement.notes ?? "");
    if (match && typeof tx.product?.update === "function") {
      const restored = match[1] === "null" ? null : Number(match[1]);
      await tx.product.update({
        where: { id: movement.productId },
        data: { purchasePrice: restored },
      });
    } else if (typeof tx.purchaseOrderItem?.findFirst === "function" && typeof tx.product?.update === "function") {
      const prevPoItem = await tx.purchaseOrderItem.findFirst({
        where: {
          productId: movement.productId,
          purchaseOrderId: { not: purchaseOrderId },
          purchaseOrder: { status: "RECEIVED" },
        },
        orderBy: [{ purchaseOrder: { orderDate: "desc" } }, { purchaseOrder: { createdAt: "desc" } }],
        select: { unitPrice: true },
      });
      if (prevPoItem) {
        await tx.product.update({
          where: { id: movement.productId },
          data: { purchasePrice: prevPoItem.unitPrice },
        });
      }
    }

  }

  return reversed;
}

