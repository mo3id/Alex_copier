import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";

/**
 * Posts the journal entries that existing sales, collections, returns and
 * supplier payments never had.
 *
 * Dry run by default: it reports exactly what it would write and writes
 * nothing. A real run is idempotent — an operation that already has an entry
 * with its reference is skipped — and it stops at the first document it cannot
 * balance rather than posting something approximate.
 */
async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const onlyCompanyId = typeof body?.companyId === "string" ? body.companyId : null;
  // A caller may narrow the run to one kind of document. Without this the run
  // posts everything it finds, which is not what "fix these five invoices"
  // means.
  const onlyKinds = Array.isArray(body?.kinds) ? new Set(body.kinds.filter((k: unknown): k is string => typeof k === "string")) : null;

  const existing = await prisma.journalEntry.findMany({
    where: { referenceType: { in: ["SALES_ORDER", "SalesOrder", "CUSTOMER_PAYMENT", "RETURN", "SUPPLIER_PAYMENT", "PurchaseOrder"] } },
    select: { referenceType: true, referenceId: true },
  });
  // The intercompany path writes "SalesOrder" while everything else writes
  // "SALES_ORDER"; a document must count as posted whichever spelling its entry
  // carries, or the backfill posts a second entry for the same invoice.
  const already = new Set(
    existing.map((e) => `${(e.referenceType === "SalesOrder" ? "SALES_ORDER" : e.referenceType)}:${e.referenceId}`),
  );

  const companyFilter = onlyCompanyId ? { companyId: onlyCompanyId } : {};

  const [sales, payments, returns, supplierPayments, purchaseInvoices] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { ...companyFilter, status: { not: "CANCELLED" } },
      select: {
        id: true, companyId: true, total: true, paidAmount: true, tradeInTotal: true,
        taxRate: true, isTaxInvoice: true, paymentMethod: true, orderDate: true, creditUsed: true,
      },
      orderBy: { orderDate: "asc" },
    }),
    prisma.customerPayment.findMany({
      where: { companyId: companyFilter.companyId ?? undefined },
      select: { id: true, companyId: true, customerId: true, amount: true, paymentDate: true },
      orderBy: { paymentDate: "asc" },
    }),
    prisma.returnTransaction.findMany({
      where: { ...companyFilter, status: { in: ["APPROVED", "COMPLETED"] } },
      select: { id: true, companyId: true, type: true, total: true, taxAmount: true, returnNumber: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.supplierPayment.findMany({
      where: { companyId: companyFilter.companyId ?? undefined },
      select: { id: true, companyId: true, amount: true, paymentDate: true },
      orderBy: { paymentDate: "asc" },
    }),
    prisma.purchaseOrder.findMany({
      where: { ...companyFilter, status: "RECEIVED" },
      select: { id: true, companyId: true, total: true, paidAmount: true, orderDate: true },
      orderBy: { orderDate: "asc" },
    }),
  ]);

  const plan: { kind: string; id: string; companyId: string; amount: number }[] = [];
  const skipped: { kind: string; id: string; reason: string }[] = [];
  const problems: { kind: string; id: string; reason: string }[] = [];

  for (const sale of sales) {
    if (already.has(`SALES_ORDER:${sale.id}`)) { skipped.push({ kind: "sale", id: sale.id, reason: "already posted" }); continue; }
    if (!sale.companyId) { problems.push({ kind: "sale", id: sale.id, reason: "no company" }); continue; }
    plan.push({ kind: "sale", id: sale.id, companyId: sale.companyId, amount: sale.total });
  }
  for (const p of payments) {
    if (already.has(`CUSTOMER_PAYMENT:${p.id}`)) { skipped.push({ kind: "collection", id: p.id, reason: "already posted" }); continue; }
    if (!p.companyId) { problems.push({ kind: "collection", id: p.id, reason: "no company" }); continue; }
    plan.push({ kind: "collection", id: p.id, companyId: p.companyId, amount: p.amount });
  }
  for (const r of returns) {
    if (already.has(`RETURN:${r.id}`)) { skipped.push({ kind: "return", id: r.id, reason: "already posted" }); continue; }
    plan.push({ kind: "return", id: r.id, companyId: r.companyId, amount: r.total });
  }
  for (const po of purchaseInvoices) {
    if (already.has(`PurchaseOrder:${po.id}`)) { skipped.push({ kind: "purchaseInvoice", id: po.id, reason: "already posted" }); continue; }
    if (!po.companyId) { problems.push({ kind: "purchaseInvoice", id: po.id, reason: "no company" }); continue; }
    // Only the invoice side is missing on these: the cash side is already
    // posted by the supplier payment's own entry (Dr payables / Cr cash), so
    // posting cash here as well would count it twice.
    plan.push({ kind: "purchaseInvoice", id: po.id, companyId: po.companyId, amount: po.total });
  }
  for (const sp of supplierPayments) {
    if (already.has(`SUPPLIER_PAYMENT:${sp.id}`)) { skipped.push({ kind: "supplierPayment", id: sp.id, reason: "already posted" }); continue; }
    if (!sp.companyId) { problems.push({ kind: "supplierPayment", id: sp.id, reason: "no company" }); continue; }
    plan.push({ kind: "supplierPayment", id: sp.id, companyId: sp.companyId, amount: sp.amount });
  }

  // A document that moves no money has nothing to post. It is skipped and
  // recorded, never given an invented entry.
  const zeroValue: { kind: string; id: string; reason: string }[] = [];
  const postable = plan.filter((item) => {
    if (onlyKinds && !onlyKinds.has(item.kind)) return false;
    if (Math.abs(item.amount) < 0.005) {
      zeroValue.push({ kind: item.kind, id: item.id, reason: "مستند بقيمة صفر — لا شيء يُرحّل" });
      return false;
    }
    return true;
  });

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      counts: { sales: sales.length, collections: payments.length, returns: returns.length, supplierPayments: supplierPayments.length, purchaseInvoices: purchaseInvoices.length },
      wouldPost: postable.length,
      zeroValue: zeroValue.length,
      zeroValueSample: zeroValue.slice(0, 5),
      alreadyPosted: skipped.length,
      problems,
      sample: plan.slice(0, 10),
    });
  }

  const written: string[] = [];
  for (const item of postable) {
    try {
      await auditTransaction(async (tx) => {
        if (item.kind === "sale") {
          const sale = sales.find((s) => s.id === item.id)!;
          const tax = Math.round(sale.total * (sale.taxRate || 0) / (100 + (sale.taxRate || 0)) * 100) / 100;
          const cash = sale.paymentMethod === "CASH" ? sale.total : Math.round((sale.paidAmount - sale.creditUsed) * 100) / 100;
          const receivable = Math.round((sale.total - cash) * 100) / 100;
          await postJournalEntry(tx, {
            companyId: sale.companyId, date: sale.orderDate,
            description: `فاتورة بيع (ترحيل سابق) ${sale.id}`,
            referenceType: "SALES_ORDER", referenceId: sale.id,
            lines: [
              ...(cash > 0 ? [{ accountId: await resolveAccountId(tx, sale.companyId, "CASH"), debit: cash }] : []),
              ...(receivable > 0 ? [{ accountId: await resolveAccountId(tx, sale.companyId, "CUSTOMER_RECEIVABLE"), debit: receivable }] : []),
              { accountId: await resolveAccountId(tx, sale.companyId, "SALES_REVENUE"), credit: Math.round((sale.total - tax) * 100) / 100 },
              ...(tax > 0 ? [{ accountId: await resolveAccountId(tx, sale.companyId, "VAT_OUTPUT"), credit: tax }] : []),
            ],
          });
        } else if (item.kind === "collection" || item.kind === "supplierPayment") {
          const row = item.kind === "collection"
            ? payments.find((p) => p.id === item.id)!
            : supplierPayments.find((p) => p.id === item.id)!;
          const date = "paymentDate" in row ? row.paymentDate : new Date();
          await postJournalEntry(tx, {
            companyId: item.companyId, date,
            description: item.kind === "collection" ? "تحصيل (ترحيل سابق)" : "دفعة مورد (ترحيل سابق)",
            referenceType: item.kind === "collection" ? "CUSTOMER_PAYMENT" : "SUPPLIER_PAYMENT",
            referenceId: item.id,
            lines: item.kind === "collection"
              ? [
                  { accountId: await resolveAccountId(tx, item.companyId, "CASH"), debit: item.amount },
                  { accountId: await resolveAccountId(tx, item.companyId, "CUSTOMER_RECEIVABLE"), credit: item.amount },
                ]
              : [
                  { accountId: await resolveAccountId(tx, item.companyId, "SUPPLIER_PAYABLE"), debit: item.amount },
                  { accountId: await resolveAccountId(tx, item.companyId, "CASH"), credit: item.amount },
                ],
          });
        } else if (item.kind === "purchaseInvoice") {
          const po = purchaseInvoices.find((p) => p.id === item.id)!;
          // The goods are in the warehouse and the supplier is owed: inventory
          // up, payables up, for the whole invoice. The cash already left in the
          // payment's own entry, so nothing here touches the treasury.
          await postJournalEntry(tx, {
            companyId: item.companyId,
            date: po.orderDate ?? new Date(),
            description: `فاتورة شراء (ترحيل سابق) ${po.id}`,
            referenceType: "PurchaseOrder",
            referenceId: po.id,
            lines: [
              { accountId: await resolveAccountId(tx, item.companyId, "INVENTORY"), debit: po.total },
              { accountId: await resolveAccountId(tx, item.companyId, "SUPPLIER_PAYABLE"), credit: po.total },
            ],
          });
        } else if (item.kind === "return") {
          const ret = returns.find((r) => r.id === item.id)!;
          const tax = Number(ret.taxAmount ?? 0);
          const net = Math.round((ret.total - tax) * 100) / 100;
          const isSale = ret.type === "SALE_RETURN";
          await postJournalEntry(tx, {
            companyId: item.companyId, date: ret.createdAt,
            description: `${isSale ? "مرتجع مبيعات" : "مرتجع مشتريات"} (ترحيل سابق) ${ret.returnNumber ?? ret.id}`,
            referenceType: "RETURN", referenceId: ret.id,
            lines: isSale
              ? [
                  { accountId: await resolveAccountId(tx, item.companyId, "SALES_REVENUE"), debit: net },
                  ...(tax > 0 ? [{ accountId: await resolveAccountId(tx, item.companyId, "VAT_OUTPUT"), debit: tax }] : []),
                  { accountId: await resolveAccountId(tx, item.companyId, "CASH"), credit: ret.total },
                ]
              : [
                  { accountId: await resolveAccountId(tx, item.companyId, "SUPPLIER_PAYABLE"), debit: ret.total },
                  { accountId: await resolveAccountId(tx, item.companyId, "INVENTORY"), credit: ret.total },
                ],
          });
        }
      });
      written.push(`${item.kind}:${item.id}`);
    } catch (error) {
      if (error instanceof AccountingError) {
        return NextResponse.json(
          { error: `توقف الترحيل عند ${item.kind} ${item.id}: ${error.message}`, code: "BACKFILL_STOPPED", written: written.length },
          { status: 409 },
        );
      }
      throw error;
    }
  }

  return NextResponse.json({
    dryRun: false,
    written: written.length,
    skipped: skipped.length,
    zeroValue: zeroValue.length,
    zeroValueSample: zeroValue.slice(0, 10),
    problems,
  });
}

export const POST = withApiErrors(POST__raw);
