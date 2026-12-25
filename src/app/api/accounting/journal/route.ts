import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";
import { periodLabel, periodWhere, resolvePeriod } from "@/lib/accounting/period-range";
import { orderByOf, resolveSort } from "@/lib/list-sort";

/** Journal entries with their lines, newest first, one page at a time. */
/** The columns the journal list can be ordered by. */
const JOURNAL_SORT_FIELDS = ["date", "entryNumber", "description"] as const;

async function GET__raw(request: Request) {
  const actor = await requirePageAccess("journal");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { searchParams } = new URL(request.url);
  const companyId = resolveCompanyId(actor, searchParams.get("companyId"));
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  }

  // One entry on its own, for the detail panel and the single-entry print.
  // The list already carries its lines, but it does not carry when the entry was
  // written or who posted it, and printing one entry must not mean printing the
  // whole journal.
  const entryId = (searchParams.get("entryId") ?? "").trim();
  if (entryId) {
    const entry = await prisma.journalEntry.findFirst({
      where: { id: entryId, companyId },
      select: {
        id: true,
        entryNumber: true,
        date: true,
        description: true,
        referenceType: true,
        referenceId: true,
        isVerified: true,
        createdAt: true,
        items: {
          // The id travels with the line: the reversing-entry screen fills its
          // account pickers from it, and without it the amounts arrived with two
          // empty accounts.
          select: { debit: true, credit: true, accountId: true, account: { select: { id: true, code: true, name: true } } },
          orderBy: { debit: "desc" },
        },
      },
    });
    if (!entry) {
      return NextResponse.json(
        { error: "القيد غير موجود في الشركة المختارة.", code: "ENTRY_NOT_FOUND" },
        { status: 404 },
      );
    }
    const posted = await prisma.approvalLog.findFirst({
      where: { entityType: "JournalEntry", entityId: entry.id },
      orderBy: { createdAt: "desc" },
      select: { action: true, createdAt: true, user: { select: { name: true } } },
    });
    const totalDebit = Math.round(entry.items.reduce((sum, line) => sum + line.debit, 0) * 100) / 100;
    const totalCredit = Math.round(entry.items.reduce((sum, line) => sum + line.credit, 0) * 100) / 100;
    return NextResponse.json({
      entry: {
        ...entry,
        totalDebit,
        totalCredit,
        postedBy: posted?.user?.name ?? null,
        postedAt: posted?.createdAt ?? null,
        postedAction: posted?.action ?? null,
      },
    });
  }

  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("pageSize") ?? 25) || 25));
  // The period is resolved on the server, so the rows, the totals and the
  // printed sheet all describe the same dates.
  const period = resolvePeriod(searchParams);
  const range = periodWhere(period);
  // «إخفاء القيود الملغاة»: the reversal half of every deleted or edited document
  // stays in the ledger (that is the audit trail) but can be folded out of the
  // list, so the day's movements read cleanly. Off by default.
  const hideReversals = searchParams.get("hideReversals") === "1";
  const where = {
    companyId,
    ...(range ? { date: range } : {}),
    ...(hideReversals
      ? {
          OR: [
            { referenceType: null },
            { NOT: { referenceType: { contains: "REVERSAL", mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const sort = resolveSort(searchParams, JOURNAL_SORT_FIELDS, { field: "date", dir: "desc" });
  const orderBy = orderByOf(sort, {
    date: { date: "desc" },
    entryNumber: { entryNumber: "desc" },
    description: { description: "asc" },
  });

  const [total, entries, totals] = await Promise.all([
    prisma.journalEntry.count({ where }),
    prisma.journalEntry.findMany({
      where,
      // The order travels with the request; only a column this list offers is
      // accepted, and the default stays newest first.
      orderBy: [orderBy, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        entryNumber: true,
        date: true,
        description: true,
        referenceType: true,
        referenceId: true,
        items: {
          select: {
            debit: true,
            credit: true,
            account: { select: { code: true, name: true } },
          },
          orderBy: { debit: "desc" },
        },
      },
    }),
    prisma.journalEntryItem.aggregate({
      where: { journalEntry: where },
      _sum: { debit: true, credit: true },
    }),
  ]);

  // تجميع الحركة على يوم/أسبوع/شهر: نفس الفلترة بالظبط، مجموع واحد لكل فترة
  // بدل صف لكل قيد، عشان الشغل اليومي يبان من غير ما تفتح كل قيد.
  const groupBy = (searchParams.get("group") ?? "").trim();
  let groups: Array<{ key: string; debit: number; credit: number; entries: number }> = [];
  if (groupBy === "day" || groupBy === "week" || groupBy === "month") {
    const dateFilter = range
      ? Prisma.sql`AND j."date" >= ${range.gte ?? new Date(0)} AND j."date" <= ${range.lte ?? new Date("2999-12-31")}`
      : Prisma.empty;
    const grouped = await prisma.$queryRaw<Array<{ bucket: Date; debit: number; credit: number; entries: number }>>`
      SELECT date_trunc(${groupBy}, j."date") AS bucket,
             COALESCE(SUM(i."debit"), 0)::float8 AS debit,
             COALESCE(SUM(i."credit"), 0)::float8 AS credit,
             COUNT(DISTINCT j."id")::int AS entries
      FROM "JournalEntry" j
      LEFT JOIN "JournalEntryItem" i ON i."journalEntryId" = j."id"
      WHERE j."companyId" = ${companyId} ${dateFilter}
      GROUP BY 1
      ORDER BY 1 DESC`;
    groups = grouped.map((row) => ({
      key: row.bucket instanceof Date ? row.bucket.toISOString() : String(row.bucket),
      debit: Math.round(Number(row.debit) * 100) / 100,
      credit: Math.round(Number(row.credit) * 100) / 100,
      entries: Number(row.entries),
    }));
  }

  return NextResponse.json({
    page,
    pageSize,
    total,
    groups,
    period: {
      preset: period.preset,
      from: period.from,
      to: period.to,
      label: periodLabel(period),
    },
    totals: {
      debit: Math.round((totals._sum.debit ?? 0) * 100) / 100,
      credit: Math.round((totals._sum.credit ?? 0) * 100) / 100,
    },
    pages: Math.max(1, Math.ceil(total / pageSize)),
    entries: entries.map((entry) => ({
      ...entry,
      totalDebit: Math.round(entry.items.reduce((s, i) => s + i.debit, 0) * 100) / 100,
      totalCredit: Math.round(entry.items.reduce((s, i) => s + i.credit, 0) * 100) / 100,
    })),
  });
}

export const GET = withApiErrors(GET__raw);
