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
  const [
    stock,
    salesLines,
    tradeInLines,
    purchaseLines,
    returns,
    machines,
    contracts,
    serviceRequests,
    custodies,
    replacements,
    journalEntries,
  ] = await Promise.all([
    // A row left at zero holds no stock, so it is not a reason to keep the
    // product. Written as "above or below zero" on purpose: `not: 0` leaves the
    // comparison open to NULL handling, and a zero row must never be what keeps
    // an archived product alive.
    prisma.warehouseInventory.count({
      where: { productId: id, OR: [{ quantity: { gt: 0 } }, { quantity: { lt: 0 } }] },
    }),
    prisma.salesOrderItem.count({ where: { productId: id } }),
    // A trade-in names the product on the other side of the same line, and a
    // trade-in return names it directly. Both are history: the product was part
    // of a deal, and deleting it would break that document.
    prisma.salesOrderItem.count({ where: { tradeInProductId: id } }),
    prisma.purchaseOrderItem.count({ where: { productId: id } }),
    prisma.returnTransaction.count({ where: { productId: id } }),
    prisma.machine.count({ where: { productId: id } }),
    // A machine of this product can be under a contract and can have workshop
    // requests; both are links that outlive the catalogue entry.
    prisma.contractMachine.count({ where: { machine: { productId: id } } }),
    prisma.serviceRequest.count({ where: { machine: { productId: id } } }),
    prisma.sparePartCustody.count({ where: { productId: id } }),
    prisma.machineReplacement.count({ where: { productId: id } }),
    // An entry that names this product by id is a record the product is still in:
    // its opening stock, its stock adjustments. Deleting the product left those
    // entries pointing at a row that no longer exists — the confirm dialog said
    // «مش مرتبط بأي سجل» while the ledger still carried 500 of inventory. Counted
    // as live so the product is archived (and stays attributable), never deleted
    // out from under its own entries.
    prisma.journalEntry.count({ where: { referenceId: id } }),
  ]);
  return summarise([
    { key: "stock", label: "أرصدة مخزون", count: stock },
    { key: "salesLines", label: "بنود بيع", count: salesLines },
    { key: "tradeInLines", label: "بنود استبدال", count: tradeInLines },
    { key: "purchaseLines", label: "بنود شراء", count: purchaseLines },
    { key: "returns", label: "مرتجعات", count: returns },
    { key: "machines", label: "ماكينات", count: machines },
    { key: "contracts", label: "عقود", count: contracts },
    { key: "serviceRequests", label: "طلبات صيانة", count: serviceRequests },
    { key: "custodies", label: "عهد", count: custodies },
    { key: "replacements", label: "استبدالات", count: replacements },
    { key: "journalEntries", label: "قيود يومية", count: journalEntries },
  ]);
}

/** The Arabic sentence shown when a record is archived instead of deleted. */
export function archivedBecauseUsedMessage(kind: "المورد" | "العميل" | "المنتج", usage: RecordUsage): string {
  const parts = usage.details.map((detail) => `${detail.label}: ${detail.count}`).join("، ");
  const because = parts ? `لأنه مرتبط بسجلات سارية (${parts})` : "لأنه مرتبط بسجلات سارية";
  // «أرشفة» is a word accountants read as "gone": the sentence says what the
  // screen will show, which is that the record is still there.
  return `هيتأرشف ${kind} ويتفضل في السجل ${because}. مش هيظهر في القوائم، لكن بياناته التاريخية باقية ومش هتتمسح.`;
}
