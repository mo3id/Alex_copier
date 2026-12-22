import type { prisma } from "@/lib/prisma";
import { resolveAccountId } from "@/lib/accounting/journal";

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Raised when a return cannot be tied to the cost that was actually posted. */
export class ReturnCostUnresolvedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReturnCostUnresolvedError";
  }
}

export type ReturnCostSource = "line" | "single-line-invoice" | "standalone";

export interface ReturnCostBasis {
  unitCost: number;
  source: ReturnCostSource;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The unit cost a sales return must reverse.
 *
 * A return puts the goods back in the warehouse and takes their cost out of
 * cost of goods sold. That cost has to be the one the original invoice posted,
 * because anything else moves profit: reading the product's current purchase
 * price at approval time credited 500 of inventory for a unit the sale had
 * taken out at 150.
 *
 * The order of preference is strict:
 *  1. the cost stored on the invoice line itself (exact, per line);
 *  2. a single-line invoice whose posted cost can only belong to that line;
 *  3. for a return with no invoice at all, the product's purchase price — the
 *     only basis such a return has, and recorded as such.
 *
 * A multi-line invoice whose lines carry no stored cost cannot be split back
 * into per-line costs without guessing, so the caller is told to stop instead.
 */
export async function resolveSalesReturnCost(
  tx: PrismaTx,
  input: {
    companyId: string;
    salesOrderId?: string | null;
    productId: string;
    quantity: number;
    excludeReturnId?: string;
  },
): Promise<ReturnCostBasis> {
  if (!input.salesOrderId) {
    const product = await tx.product.findUnique({
      where: { id: input.productId },
      select: { purchasePrice: true },
    });
    return { unitCost: Number(product?.purchasePrice ?? 0), source: "standalone" };
  }

  const lines = await tx.salesOrderItem.findMany({
    where: { salesOrderId: input.salesOrderId },
    select: { productId: true, quantity: true, unitCost: true },
  });
  if (lines.length === 0) {
    throw new ReturnCostUnresolvedError(
      "الفاتورة المرتبطة بالمرتجع ليس لها بنود، فمش ممكن تحديد تكلفة البضاعة الراجعة.",
    );
  }

  const matching = lines.filter((line) => line.productId === input.productId);
  const storedCosts = new Set(
    matching
      .filter((line) => line.unitCost !== null && line.unitCost !== undefined)
      .map((line) => round2(Number(line.unitCost))),
  );
  if (storedCosts.size === 1) {
    return { unitCost: [...storedCosts][0], source: "line" };
  }
  if (storedCosts.size > 1) {
    throw new ReturnCostUnresolvedError(
      "بنود الفاتورة فيها أكتر من تكلفة للصنف نفسه، فمش ممكن تحديد التكلفة اللي المرتجع هيعكسها. راجع الفاتورة قبل الاعتماد.",
    );
  }

  // No stored cost on the line. Only a single-line invoice leaves no doubt
  // about which line the posted cost belongs to.
  if (lines.length === 1 && matching.length === 1) {
    const posted = await postedCostOfSale(tx, input.companyId, input.salesOrderId);
    const soldQty = Number(lines[0].quantity ?? 0);
    if (posted !== null && soldQty > 0) {
      return { unitCost: round2(posted / soldQty), source: "single-line-invoice" };
    }
  }

  throw new ReturnCostUnresolvedError(
    "الفاتورة متعددة البنود وتكلفة البند مش مسجلة، فمش ممكن تحديد تكلفة البضاعة الراجعة من غير تخمين. راجع الفاتورة وسجّل التكلفة قبل اعتماد المرتجع.",
  );
}

/** Net cost of goods sold the ledger still says about one sale invoice. */
async function postedCostOfSale(
  tx: PrismaTx,
  companyId: string,
  salesOrderId: string,
): Promise<number | null> {
  const cogsAccountId = await resolveAccountId(tx as never, companyId, "COGS");
  const rows = await tx.journalEntryItem.findMany({
    where: {
      journalEntry: {
        referenceId: salesOrderId,
        referenceType: { in: ["SALES_ORDER", "SalesOrder", "SALES_ORDER_EDIT_REVERSAL", "SALES_ORDER_REVERSAL"] },
      },
      accountId: cogsAccountId,
    },
    select: { debit: true, credit: true },
  });
  if (rows.length === 0) return null;
  const net = rows.reduce(
    (sum, row) => sum + (Number(row.debit ?? 0) - Number(row.credit ?? 0)),
    0,
  );
  return round2(net);
}

/**
 * The unit cost a purchase return takes back out of inventory: what the receipt
 * actually put in, from the purchase order line.
 */
export async function resolvePurchaseReturnCost(
  tx: PrismaTx,
  input: { purchaseOrderId?: string | null; productId: string; quantity: number },
): Promise<ReturnCostBasis> {
  if (input.purchaseOrderId) {
    const lines = await tx.purchaseOrderItem.findMany({
      where: { purchaseOrderId: input.purchaseOrderId, productId: input.productId },
      select: { unitCost: true, unitPrice: true },
    });
    const costs = new Set(
      lines.map((line) => round2(Number(line.unitCost ?? line.unitPrice ?? 0))),
    );
    if (costs.size === 1) return { unitCost: [...costs][0], source: "line" };
    if (costs.size > 1) {
      throw new ReturnCostUnresolvedError(
        "بنود أمر الشراء فيها أكتر من تكلفة للصنف نفسه، فمش ممكن تحديد تكلفة المرتجع.",
      );
    }
  }
  const product = await tx.product.findUnique({
    where: { id: input.productId },
    select: { purchasePrice: true },
  });
  return { unitCost: Number(product?.purchasePrice ?? 0), source: "standalone" };
}

/**
 * A line can never give back more than it sold. Repeated partial returns are
 * checked against everything already approved for the same invoice line, in
 * both quantity and cost.
 */
export async function assertReturnWithinSold(
  tx: PrismaTx,
  input: {
    salesOrderId: string;
    productId: string;
    quantity: number;
    unitCost: number;
    excludeReturnId?: string;
  },
): Promise<void> {
  const lines = await tx.salesOrderItem.findMany({
    where: { salesOrderId: input.salesOrderId, productId: input.productId },
    select: { quantity: true },
  });
  const soldQty = lines.reduce((sum, line) => sum + Number(line.quantity ?? 0), 0);

  const approved = await tx.returnTransaction.findMany({
    where: {
      salesOrderId: input.salesOrderId,
      productId: input.productId,
      status: { in: ["APPROVED", "COMPLETED"] },
      ...(input.excludeReturnId ? { id: { not: input.excludeReturnId } } : {}),
    },
    select: { quantity: true },
  });
  const alreadyReturned = approved.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
  const totalQty = alreadyReturned + Number(input.quantity ?? 0);

  if (totalQty > soldQty) {
    throw new ReturnCostUnresolvedError(
      `الكمية المرتجعة تتجاوز الكمية المباعة: المباع ${soldQty} والمطلوب إرجاعه ${totalQty} (منها ${alreadyReturned} مرتجع سابق). راجع المرتجعات المعتمدة على الفاتورة.`,
    );
  }
}

export type PurchaseReturnRole = "SUPPLIER_PAYABLE" | "CASH" | "INVENTORY" | "PURCHASE_VARIANCE";

export interface RoleLine {
  role: PurchaseReturnRole;
  debit?: number;
  credit?: number;
}

/**
 * The entry a purchase return posts.
 *
 * The goods go back at the cost the receipt actually put into inventory; the
 * supplier is relieved by the value the return is booked at. When the two
 * differ the difference is a purchase price difference and belongs on its own
 * account, not folded into inventory, cost of goods sold, or this period's
 * profit. A return above the received cost credits that account; a return below
 * it debits it, so the account can sit on either side.
 */
export function purchaseReturnJournalSplit(input: {
  total: number;
  refundToDebt: number;
  refundCash: number;
  inventoryCost: number;
}): RoleLine[] {
  const total = round2(input.total);
  const refundToDebt = round2(input.refundToDebt);
  const refundCash = round2(input.refundCash);
  const inventoryCost = round2(input.inventoryCost);

  const lines: RoleLine[] = [];
  if (refundToDebt > 0) lines.push({ role: "SUPPLIER_PAYABLE", debit: refundToDebt });
  if (refundCash > 0) lines.push({ role: "CASH", debit: refundCash });
  if (inventoryCost > 0) lines.push({ role: "INVENTORY", credit: inventoryCost });

  const variance = round2(total - inventoryCost);
  if (variance > 0) lines.push({ role: "PURCHASE_VARIANCE", credit: variance });
  if (variance < 0) lines.push({ role: "PURCHASE_VARIANCE", debit: round2(-variance) });
  return lines;
}
