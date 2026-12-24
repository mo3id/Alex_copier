import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";
import { periodLabel, periodWhere, resolvePeriod } from "@/lib/accounting/period-range";

/**
 * The ledger of one account: every line that touched it, in date order, with the
 * balance after each line. The opening figure is what the account carried in
 * before the period, so the last balance here must equal the trial balance's
 * closing figure for the same account and period.
 */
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
  const accountId = (searchParams.get("accountId") ?? "").trim();
  if (!accountId) {
    return NextResponse.json({ error: "اختر الحساب أولاً.", code: "ACCOUNT_REQUIRED" }, { status: 400 });
  }

  const account = await prisma.account.findFirst({
    where: { id: accountId, companyId },
    select: { id: true, code: true, name: true, accountType: true },
  });
  if (!account) {
    return NextResponse.json({ error: "الحساب مش تابع للشركة", code: "ACCOUNT_NOT_FOUND" }, { status: 404 });
  }

  const period = resolvePeriod(searchParams);
  const range = periodWhere(period);

  const [opening, lines] = await Promise.all([
    period.from
      ? prisma.journalEntryItem.aggregate({
          where: { accountId, journalEntry: { companyId, date: { lt: range?.gte } } },
          _sum: { debit: true, credit: true },
        })
      : Promise.resolve({ _sum: { debit: 0, credit: 0 } }),
    prisma.journalEntryItem.findMany({
      where: { accountId, journalEntry: { companyId, ...(range ? { date: range } : {}) } },
      select: {
        debit: true,
        credit: true,
        journalEntry: {
          select: { entryNumber: true, date: true, description: true, referenceType: true },
        },
      },
      orderBy: [{ journalEntry: { date: "asc" } }, { journalEntry: { createdAt: "asc" } }],
    }),
  ]);

  const openingBalance =
    Math.round((((opening._sum.debit ?? 0) - (opening._sum.credit ?? 0)) * 100)) / 100;
  let running = openingBalance;
  const rows = lines.map((line) => {
    running = Math.round((running + (line.debit ?? 0) - (line.credit ?? 0)) * 100) / 100;
    return {
      date: line.journalEntry.date,
      entryNumber: line.journalEntry.entryNumber,
      description: line.journalEntry.description,
      referenceType: line.journalEntry.referenceType,
      debit: Math.round((line.debit ?? 0) * 100) / 100,
      credit: Math.round((line.credit ?? 0) * 100) / 100,
      balance: running,
    };
  });

  const totalDebit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const totalCredit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;

  return NextResponse.json({
    account,
    period: { label: periodLabel(period) },
    openingBalance,
    rows,
    totals: { debit: totalDebit, credit: totalCredit, closing: running },
  });
}

export const GET = withApiErrors(GET__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
