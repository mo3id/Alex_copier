import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";
import { periodLabel, periodWhere, resolvePeriod } from "@/lib/accounting/period-range";

/** Journal entries with their lines, newest first, one page at a time. */
async function GET__raw(request: Request) {
  const actor = await requirePageAccess("companies");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { searchParams } = new URL(request.url);
  const companyId = resolveCompanyId(actor, searchParams.get("companyId"));
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  }

  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("pageSize") ?? 25) || 25));
  // The period is resolved on the server, so the rows, the totals and the
  // printed sheet all describe the same dates.
  const period = resolvePeriod(searchParams);
  const range = periodWhere(period);
  const where = { companyId, ...(range ? { date: range } : {}) };

  const [total, entries, totals] = await Promise.all([
    prisma.journalEntry.count({ where }),
    prisma.journalEntry.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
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

  return NextResponse.json({
    page,
    pageSize,
    total,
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
