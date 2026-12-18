import { round2 } from "@/lib/purchase-pricing";
import { AccountingError } from "@/lib/accounting/journal";
import type { PrismaTx } from "@/lib/treasury";

export const PURCHASE_JE_REF = "PurchaseOrder";

export interface PurchaseJournalPo {
  id: string;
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

/** Remove the journal entry of a purchase invoice (delete, cancel, un-receive). */
export async function deletePurchaseJournal(tx: PrismaTx, purchaseOrderId: string) {
  await tx.journalEntry.deleteMany({ where: { referenceType: PURCHASE_JE_REF, referenceId: purchaseOrderId } });
}

/**
 * One balanced entry per received purchase invoice (rebuilt on every change):
 *   Dr Inventory (1200)      net invoice + shipping   (invoice total cost)
 *     Cr Cash/Treasury (1001)  amount paid to the supplier + shipping paid by the company
 *     Cr Payables (2001)       net invoice - paid      (what is still owed to the supplier)
 * The discount is already out of the net invoice, so it moves no cash. Returns
 * warnings instead of throwing: a missing chart of accounts never blocks the invoice.
 */
export async function syncPurchaseJournal(tx: PrismaTx, po: PurchaseJournalPo): Promise<string[]> {
  await deletePurchaseJournal(tx, po.id);
  if (po.status !== "RECEIVED" || !po.companyId) return [];

  const [cash, inventory, payables] = await Promise.all([
    tx.account.findFirst({ where: { companyId: po.companyId, code: "1001" } }),
    tx.account.findFirst({ where: { companyId: po.companyId, code: "1200" } }),
    tx.account.findFirst({ where: { companyId: po.companyId, code: "2001" } }),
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
  const ref = po.invoiceNumber ? `#${po.invoiceNumber}` : `#${po.id.slice(0, 8)}`;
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
