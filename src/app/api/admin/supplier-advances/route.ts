import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

/**
 * One-off reclassification of supplier payments that carry no purchase order.
 *
 * The cash really left the treasury, so those payments are not deleted. What is
 * wrong is the side they sit on: each one debited payables (2001), which turns
 * a genuine liability into a debit balance. They are advances to suppliers, so
 * they belong on 1305 «دفعات مقدمة للموردين» as an asset.
 *
 * One entry per company, referencing the payments, idempotent: a company that
 * already carries the entry is reported as done rather than posted twice.
 */
const REF = "SUPPLIER_ADVANCE_RECLASS";
const ADVANCE_CODE = "1305";
const ADVANCE_NAME = "دفعات مقدمة للموردين";

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun === true;
  const companies = await prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });

  const report = [];
  for (const company of companies) {
    const payments = await prisma.supplierPayment.findMany({
      where: { companyId: company.id, purchaseOrderId: null },
      select: { id: true, amount: true, paymentDate: true, docNumber: true, supplier: { select: { name: true } } },
      orderBy: { paymentDate: "asc" },
    });
    const total = Math.round(payments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0) * 100) / 100;

    const [advanceAccount, posted] = await Promise.all([
      prisma.account.findFirst({ where: { companyId: company.id, code: ADVANCE_CODE }, select: { id: true } }),
      prisma.journalEntry.findFirst({ where: { companyId: company.id, referenceType: REF }, select: { id: true, entryNumber: true } }),
    ]);

    if (total <= 0.005) {
      report.push({ companyId: company.id, company: company.name, payments: payments.length, total, action: "nothing to reclassify", postedEntry: posted?.entryNumber ?? null });
      continue;
    }
    if (posted) {
      report.push({ companyId: company.id, company: company.name, payments: payments.length, total, action: "already posted", postedEntry: posted.entryNumber });
      continue;
    }
    if (dryRun) {
      report.push({ companyId: company.id, company: company.name, payments: payments.length, total, action: "would post", advanceAccount: advanceAccount ? "exists" : "to be created" });
      continue;
    }

    const result = await prisma.$transaction(async (tx) => {
      const advance = advanceAccount
        ? advanceAccount
        : await tx.account.create({
            data: { companyId: company.id, code: ADVANCE_CODE, name: ADVANCE_NAME, accountType: "ASSET", isActive: true },
            select: { id: true },
          });
      const payable = await resolveAccountId(tx, company.id, "SUPPLIER_PAYABLE");
      const entryId = await postJournalEntry(tx, {
        companyId: company.id,
        date: new Date(),
        description: `إعادة تصنيف ${payments.length} دفعة مورد بدون فاتورة إلى دفعات مقدمة — ${total.toFixed(2)}`,
        referenceType: REF,
        referenceId: company.id,
        lines: [
          { accountId: advance.id, debit: total, credit: 0 },
          { accountId: payable, debit: 0, credit: total },
        ],
      });
      return entryId;
    }, { timeout: 30_000, maxWait: 15_000 });

    report.push({ companyId: company.id, company: company.name, payments: payments.length, total, action: "posted", entryId: result });
  }

  return NextResponse.json({ dryRun, companies: report });
}

export const POST = withApiErrors(POST__raw);
