import { round2 } from "@/lib/purchase-pricing";
import { AccountingError, resolveAccountId } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";
import { closeOutJournalEntries } from "@/lib/journal-reversal";

export const PURCHASE_JE_REF = "PurchaseOrder";
export const PURCHASE_JE_REVERSAL = "PurchaseOrderReversal";

export interface PurchaseJournalPo {
  id: string;
  orderNumber?: string | null;
  companyId: string;
  orderDate: Date | string | null;
  invoiceNumber: string | null;
  status: string;
  total: number;
  discountAmount: number;
  shippingCost: number;
  paidAmount: number;
}

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

/**
 * Close out the journal entry of a purchase invoice (delete, cancel, un-receive,
 * or a rebuild after an edit) without deleting it.
 *
 * Momen's rule: no entry ever leaves the ledger. The entry that stands for this
 * invoice is reversed with one entry carrying the reason and the order number,
 * so the ledger keeps the story and the net on every account is zero. A rebuild
 * then posts the corrected entry on top.
 */
export async function closeOutPurchaseJournal(
  tx: PrismaTx,
  purchaseOrderId: string,
  companyId: string,
  reason: string,
): Promise<boolean> {
  return closeOutJournalEntries(tx, {
    // Both the standing entry and the reversals posted for it: the net of the
    // pair is what the invoice still says, so a second rebuild reverses only the
    // corrected entry and never the original twice.
    referenceTypes: [PURCHASE_JE_REF, PURCHASE_JE_REVERSAL],
    referenceId: purchaseOrderId,
    companyId,
    reason,
    reversalReferenceType: PURCHASE_JE_REVERSAL,
  });
}

/**
 * One balanced entry per received purchase invoice (rebuilt on every change):
 *   Dr Inventory (1200)      net invoice + shipping   (invoice total cost)
 *     Cr Cash/Treasury (1001)  amount paid to the supplier + shipping paid by the company
 *     Cr Payables (2001)       net invoice - paid      (what is still owed to the supplier)
 * The discount is already out of the net invoice, so it moves no cash. Returns
 * warnings instead of throwing: a missing chart of accounts never blocks the invoice.
 */
/**
 * Un-receiving an order takes the goods back out of the warehouse, so the
 * invoice entry that booked them into inventory has to come off the books with
 * them — otherwise the balance sheet carries stock that is not there. The entry
 * is rebuilt from the order's state the moment the order is received again.
 */
export function unreceiveRemovesJournal(wasReceived: boolean, becomesReceived: boolean): boolean {
  return wasReceived && !becomesReceived;
}

export async function syncPurchaseJournal(tx: PrismaTx, po: PurchaseJournalPo): Promise<string[]> {
  // The invoice's standing entry is closed out with a reversal, never deleted:
  // the corrected entry is posted on top of it below.
  await closeOutPurchaseJournal(
    tx,
    po.id,
    po.companyId,
    `إعادة بناء قيد فاتورة شراء ${po.invoiceNumber ? `#${po.invoiceNumber}` : `#${po.orderNumber ?? po.id.slice(0, 8)}`}`,
  );
  // The supplier statement counts a confirmed order as payable the moment it is
  // confirmed, so the ledger has to say the same thing at that same moment.
  // A credit order therefore posts its payable at CONFIRMED; a cash order has
  // already paid and owes nothing, so it posts nothing here. Receiving rebuilds
  // the same entry (one per order), so the liability is never counted twice.
  const owedAtCreation = round2((Number(po.total) || 0) - Math.min(Number(po.paidAmount) || 0, Number(po.total) || 0));
  const postsNow = po.status === "RECEIVED" || (po.status === "CONFIRMED" && owedAtCreation > 0);
  if (!postsNow || !po.companyId) return [];

  // Roles first, so a company whose chart uses different codes still posts to
  // the right accounts. The fixed codes remain the fallback inside
  // resolveAccountId for a company that has no mapping yet.
  const [cashId, inventoryId, payablesId] = await Promise.all([
    resolveAccountId(tx as never, po.companyId, "CASH"),
    resolveAccountId(tx as never, po.companyId, "INVENTORY"),
    resolveAccountId(tx as never, po.companyId, "SUPPLIER_PAYABLE"),
  ]);
  const [cash, inventory, payables] = await Promise.all([
    tx.account.findFirst({ where: { id: cashId } }),
    tx.account.findFirst({ where: { id: inventoryId } }),
    tx.account.findFirst({ where: { id: payablesId } }),
  ]);
  const missing = [!cash && "1001 الصندوق", !inventory && "1200 المخزون", !payables && "2001 الدائنون"].filter(Boolean);
  if (!cash || !inventory || !payables) {
    // Saving the invoice without its entry left stock and the supplier
    // liability on the books with nothing in the ledger. Refuse instead, and
    // name the step that opens the way.
    throw new AccountingError(
      `مش هنقدر نحفظ فاتورة الشراء لأن دليل حسابات الشركة ناقص (${missing.join("، ")}). افتح دليل الحسابات واعمل المجموعة القياسية بزرار واحد، وبعدها احفظ الفاتورة تاني.`,
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }

  const net = Number(po.total) || 0;
  const shipping = Number(po.shippingCost) || 0;
  const paid = Math.max(0, Math.min(Number(po.paidAmount) || 0, net));
  const owed = round2(net - paid);
  const debitTotal = round2(net + shipping);
  if (debitTotal <= 0) return [];

  const cashOut = round2(paid + shipping);
  // The ledger has to name the document a person can look up: the supplier
  // invoice number when there is one, otherwise the order number. An id prefix
  // means nothing to whoever reads the journal.
  const ref = po.invoiceNumber ? `#${po.invoiceNumber}` : `#${po.orderNumber ?? po.id.slice(0, 8)}`;
  const discountNote = (po.discountAmount || 0) > 0 ? ` — خصم ${po.discountAmount}` : "";
  await tx.journalEntry.create({
    data: {
      companyId: po.companyId,
      entryNumber: `JE-PO-${suffix()}`,
      date: po.orderDate ? new Date(po.orderDate) : new Date(),
      description: `فاتورة شراء ${ref}${discountNote}${shipping > 0 ? ` — نقل ${shipping}` : ""}`,
      referenceType: PURCHASE_JE_REF,
      referenceId: po.id,
      isVerified: true,
      items: {
        create: [
          { accountId: inventory.id, debit: debitTotal, credit: 0 },
          ...(cashOut > 0 ? [{ accountId: cash.id, debit: 0, credit: cashOut }] : []),
          ...(owed > 0 ? [{ accountId: payables.id, debit: 0, credit: owed }] : []),
        ],
      },
    },
  });
  return [];
}
