import { prisma } from "@/lib/prisma";

/**
 * "Still in use" has to mean "referenced by something that still carries an
 * effect".
 *
 * The delete guards counted every row that pointed at a record, including rows
 * that no longer mean anything: a treasury voucher that was reversed, the
 * reversal row that undid it, an inventory row left at zero. The result was
 * that a supplier, customer or product touched once and then fully reversed
 * could never be deleted, and its name stayed reserved forever. The user was
 * told «احذف أو اعكس السندات أولاً» while both of those routes were closed.
 *
 * One rule, one place, so the three pages cannot drift apart again.
 */
export interface UsageDetail {
  key: string;
  label: string;
  count: number;
}

export interface RecordUsage {
  /** References that still change a balance, a stock level or a document. */
  live: number;
  details: UsageDetail[];
}

function summarise(details: UsageDetail[]): RecordUsage {
  const used = details.filter((detail) => detail.count > 0);
  return { live: used.reduce((sum, detail) => sum + detail.count, 0), details: used };
}

/**
 * Treasury vouchers that still affect a balance: not deleted, not a reversal,
 * and not the original of a reversal. A reversed pair nets to zero, so neither
 * half keeps anything alive.
 */
export async function liveTreasuryVouchers(where: {
  supplierId?: string;
  customerId?: string;
}): Promise<number> {
  const rows = await prisma.treasuryTransaction.findMany({
    where: { ...where, isDeleted: false },
    select: { id: true, reversedTransactionId: true },
  });
  const reversedIds = new Set(
    rows.map((row) => row.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  return rows.filter((row) => !row.reversedTransactionId && !reversedIds.has(row.id)).length;
}

export async function supplierUsage(id: string): Promise<RecordUsage> {
  const [purchaseOrders, payments, liveVouchers] = await Promise.all([
    prisma.purchaseOrder.count({ where: { supplierId: id } }),
    typeof prisma.supplierPayment?.count === "function"
      ? prisma.supplierPayment.count({ where: { supplierId: id } })
      : Promise.resolve(0),
    liveTreasuryVouchers({ supplierId: id }),
  ]);
  return summarise([
    { key: "purchaseOrders", label: "أوامر شراء", count: purchaseOrders },
    { key: "payments", label: "دفعات مالية", count: payments },
    { key: "treasuryVouchers", label: "سندات خزينة سارية", count: liveVouchers },
  ]);
}

export async function customerUsage(id: string): Promise<RecordUsage> {
  const [machines, requests, contracts, orders, settlements, liveVouchers] = await Promise.all([
    prisma.machine.count({ where: { currentOwnerId: id } }),
    prisma.serviceRequest.count({ where: { customerId: id } }),
    prisma.contract.count({ where: { customerId: id } }),
    prisma.salesOrder.count({ where: { customerId: id } }),
    prisma.settlement.count({ where: { customerId: id } }),
    liveTreasuryVouchers({ customerId: id }),
  ]);
  return summarise([
    { key: "machines", label: "ماكينات", count: machines },
    { key: "serviceRequests", label: "طلبات صيانة", count: requests },
    { key: "contracts", label: "عقود", count: contracts },
    { key: "salesOrders", label: "أوامر بيع", count: orders },
    { key: "settlements", label: "تسويات", count: settlements },
    { key: "treasuryVouchers", label: "سندات خزينة سارية", count: liveVouchers },
  ]);
}

export async function productUsage(id: string): Promise<RecordUsage> {
  const [stock, salesLines, purchaseLines, returns, machines, custodies] = await Promise.all([
    // A row left at zero holds no stock, so it is not a reason to keep the product.
    prisma.warehouseInventory.count({ where: { productId: id, quantity: { not: 0 } } }),
    prisma.salesOrderItem.count({ where: { productId: id } }),
    prisma.purchaseOrderItem.count({ where: { productId: id } }),
    prisma.returnTransaction.count({ where: { productId: id } }),
    prisma.machine.count({ where: { productId: id } }),
    prisma.sparePartCustody.count({ where: { productId: id } }),
  ]);
  return summarise([
    { key: "stock", label: "أرصدة مخزون", count: stock },
    { key: "salesLines", label: "بنود بيع", count: salesLines },
    { key: "purchaseLines", label: "بنود شراء", count: purchaseLines },
    { key: "returns", label: "مرتجعات", count: returns },
    { key: "machines", label: "ماكينات", count: machines },
    { key: "custodies", label: "عهد", count: custodies },
  ]);
}

/** The Arabic sentence shown when a record is archived instead of deleted. */
export function archivedBecauseUsedMessage(kind: "المورد" | "العميل" | "المنتج", usage: RecordUsage): string {
  const parts = usage.details.map((detail) => `${detail.label}: ${detail.count}`).join("، ");
  const because = parts ? `لأنه مرتبط بسجلات سارية (${parts})` : "لأنه مرتبط بسجلات سارية";
  return `تم أرشفة ${kind} بدل حذفه ${because}. لن يظهر في القوائم، وبياناته التاريخية باقية.`;
}
