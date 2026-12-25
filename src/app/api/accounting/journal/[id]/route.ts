import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { auditTransaction, claimAudit, recordAudit } from "@/lib/audit";
import { traceError } from "@/lib/prisma-errors";

/**
 * Deleting one journal entry.
 *
 * The books keep every entry — that is why a mistake is normally fixed by a
 * reversing entry. A test round, however, leaves entries behind that nothing
 * answers: an archived product keeps its opening entry, and a deleted document
 * leaves «عكس قيد حذف السند» with no document. The people who own the books need
 * a way to remove exactly that, and only that:
 *
 *  - the three finance roles that already hold full access may do it;
 *  - the reason is mandatory and travels with the audit row;
 *  - the audit row is written inside the same transaction, with the entry
 *    number, date, description and every line, BEFORE the entry goes, so the
 *    log still says what was deleted after the row is gone.
 */
const MAY_DELETE_ENTRY = ["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"];

async function DELETE__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireAuth();
  if (!actor) return authFailure(null);
  if (!MAY_DELETE_ENTRY.includes(String(actor.role))) {
    return NextResponse.json(
      { error: "حذف القيود متاح للمدير العام ومدير الشركة والمحاسب فقط.", code: "ENTRY_DELETE_FORBIDDEN" },
      { status: 403 },
    );
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const reason = typeof (body as { reason?: unknown }).reason === "string" ? (body as { reason: string }).reason.trim() : "";
  if (reason.length < 5) {
    return NextResponse.json({ error: "سبب الحذف إلزامي — اكتب سبب واضح (5 حروف على الأقل).", code: "REASON_REQUIRED" }, { status: 400 });
  }

  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    include: {
      items: { include: { account: { select: { code: true, name: true } } } },
      company: { select: { name: true, nameAr: true } },
    },
  });
  if (!entry) {
    return NextResponse.json({ error: "القيد غير موجود.", code: "ENTRY_NOT_FOUND" }, { status: 404 });
  }
  if (!canViewCompanyReport(actor as CompanyScopedActor, entry.companyId)) {
    return NextResponse.json({ error: "هذا القيد يخص شركة أخرى.", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const total = entry.items.reduce((sum, line) => sum + Number(line.debit), 0);
  const snapshot = {
    entryNumber: entry.entryNumber,
    date: entry.date,
    description: entry.description,
    referenceType: entry.referenceType,
    referenceId: entry.referenceId,
    total: Math.round(total * 100) / 100,
    company: entry.company?.nameAr || entry.company?.name || entry.companyId,
    lines: entry.items.map((line) => ({
      account: `${line.account?.code ?? ""} ${line.account?.name ?? ""}`.trim(),
      debit: Number(line.debit),
      credit: Number(line.credit),
    })),
    reason,
  };

  claimAudit("JournalEntry");
  await auditTransaction(async (tx) => {
    await recordAudit(tx, {
      entity: "JournalEntry",
      entityId: entry.id,
      action: "DELETE",
      before: snapshot,
      after: null,
    });
    await tx.journalEntryItem.deleteMany({ where: { journalEntryId: entry.id } });
    await tx.journalEntry.delete({ where: { id: entry.id } });
  });

  return NextResponse.json({ deleted: true, entryNumber: entry.entryNumber, total: snapshot.total });
}

export const DELETE = withApiErrors(DELETE__raw);
