import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";

/**
 * One-off cleanup: journal entries whose sales order no longer exists.
 *
 * An entry counts as orphaned only when its reference resolves to nothing: no
 * SalesOrder, and no intercompany invoice carrying the same id. Intercompany
 * entries are written with referenceType "SalesOrder" and their document lives
 * on InterCompanyInvoice, so deleting them by reference type alone would strip
 * the entries behind live documents.
 *
 * Dry run by default. A real run deletes only the ids it was given, re-checks
 * each one inside the transaction, and refuses anything that has become
 * referenced in the meantime.
 */
async function GET__raw() {
  const actor = await requireAuth();
  if (!actor) return authFailure(actor);

  const candidates = await prisma.journalEntry.findMany({
    where: { referenceType: { in: ["SalesOrder", "SALES_ORDER"] } },
    select: {
      id: true,
      companyId: true,
      entryNumber: true,
      date: true,
      description: true,
      referenceId: true,
      items: { select: { debit: true, credit: true } },
    },
    orderBy: { date: "asc" },
  });

  const orderIds = [...new Set(candidates.map((entry) => entry.referenceId).filter(Boolean))] as string[];
  const [orders, interCompany] = await Promise.all([
    prisma.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true } }),
    prisma.interCompanyInvoice.findMany({ where: { salesOrderId: { in: orderIds } }, select: { salesOrderId: true } }),
  ]);
  const liveOrders = new Set(orders.map((order) => order.id));
  const liveInterCompany = new Set(interCompany.map((invoice) => invoice.salesOrderId).filter(Boolean) as string[]);

  const orphans = candidates
    .filter((entry) => entry.referenceId && !liveOrders.has(entry.referenceId) && !liveInterCompany.has(entry.referenceId))
    .map((entry) => ({
      id: entry.id,
      companyId: entry.companyId,
      entryNumber: entry.entryNumber,
      date: entry.date,
      description: entry.description,
      referenceId: entry.referenceId,
      debit: Math.round(entry.items.reduce((sum, item) => sum + Number(item.debit ?? 0), 0) * 100) / 100,
    }));

  return NextResponse.json({ orphanCount: orphans.length, orphans });
}

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id: unknown): id is string => typeof id === "string") : [];
  const confirmed = body?.confirm === true;
  if (ids.length === 0) {
    return NextResponse.json({ error: "لازم تحدد القيود المطلوب حذفها" }, { status: 400 });
  }
  if (!confirmed) {
    return NextResponse.json({ error: "الحذف محتاج تأكيد صريح (confirm: true)" }, { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const deleted: string[] = [];
    const refused: Array<{ id: string; reason: string }> = [];
    for (const id of ids) {
      const entry = await tx.journalEntry.findUnique({
        where: { id },
        select: { id: true, referenceId: true, referenceType: true },
      });
      if (!entry) {
        refused.push({ id, reason: "القيد مش موجود" });
        continue;
      }
      if (entry.referenceId) {
        const [order, invoice] = await Promise.all([
          tx.salesOrder.findUnique({ where: { id: entry.referenceId }, select: { id: true } }),
          tx.interCompanyInvoice.findFirst({ where: { salesOrderId: entry.referenceId }, select: { id: true } }),
        ]);
        if (order || invoice) {
          refused.push({ id, reason: "بقى مرتبط بمستند موجود — ماتحذفش" });
          continue;
        }
      }
      await tx.journalEntry.delete({ where: { id } });
      deleted.push(id);
    }
    return { deleted, refused };
  }, { timeout: 30_000, maxWait: 15_000 });

  return NextResponse.json({
    message: `اتحذف ${result.deleted.length} قيد، واترفض ${result.refused.length}.`,
    ...result,
  });
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
