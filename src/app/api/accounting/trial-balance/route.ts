import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";
import { periodLabel, periodWhere, resolvePeriod } from "@/lib/accounting/period-range";

/**
 * Trial balance per company, computed from the journal lines — never from the
 * stored opening figure. Debits and credits must match, and the response says
 * so plainly rather than leaving the reader to check.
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

  // A trial balance over a period needs three columns, not one: what the account
  // carried in, what moved during the period, and what it carries out. Without
  // the opening figure a period that balances on movement alone can look broken.
  const period = resolvePeriod(searchParams);
  const range = periodWhere(period);
  const includeOpening = searchParams.get("opening") !== "0";

  const [grouped, openingGrouped] = await Promise.all([
    prisma.journalEntryItem.groupBy({
      by: ["accountId"],
      where: { journalEntry: { companyId, ...(range ? { date: range } : {}) } },
      _sum: { debit: true, credit: true },
    }),
    includeOpening && period.from
      ? prisma.journalEntryItem.groupBy({
          by: ["accountId"],
          where: { journalEntry: { companyId, date: { lt: period.from } } },
          _sum: { debit: true, credit: true },
        })
      : Promise.resolve([] as { accountId: string; _sum: { debit: number | null; credit: number | null } }[]),
  ]);

  const accountIds = Array.from(new Set([...grouped, ...openingGrouped].map((g) => g.accountId)));
  const openingById = new Map(
    openingGrouped.map((g) => [g.accountId, { debit: Math.round((g._sum.debit ?? 0) * 100) / 100, credit: Math.round((g._sum.credit ?? 0) * 100) / 100 }]),
  );

  const accounts = await prisma.account.findMany({
    where: { id: { in: accountIds } },
    select: { id: true, code: true, name: true, accountType: true },
  });
  const byId = new Map(accounts.map((a) => [a.id, a]));

  const movementById = new Map(
    grouped.map((g) => [
      g.accountId,
      { debit: Math.round((g._sum.debit ?? 0) * 100) / 100, credit: Math.round((g._sum.credit ?? 0) * 100) / 100 },
    ]),
  );

  const round = (value: number) => Math.round(value * 100) / 100;
  const rows = accountIds
    .map((accountId) => {
      const account = byId.get(accountId);
      const opening = openingById.get(accountId) ?? { debit: 0, credit: 0 };
      const movement = movementById.get(accountId) ?? { debit: 0, credit: 0 };
      // Each column is reported net: an account is either a debit or a credit
      // balance, never both, so the three groups read the way an accountant reads
      // them and the totals balance on every column.
      const openingNet = round(opening.debit - opening.credit);
      const movementNet = round(movement.debit - movement.credit);
      const closingNet = round(openingNet + movementNet);
      return {
        accountId,
        code: account?.code ?? "",
        name: account?.name ?? "",
        accountType: account?.accountType ?? "",
        openingDebit: openingNet > 0 ? openingNet : 0,
        openingCredit: openingNet < 0 ? -openingNet : 0,
        // The movement columns are gross: what was actually debited and credited
        // on the account during the period. That is what makes the trial balance
        // add up to the journal's own totals; the closing columns carry the net
        // balance the account stands at.
        movementDebit: movement.debit,
        movementCredit: movement.credit,
        closingDebit: closingNet > 0 ? closingNet : 0,
        closingCredit: closingNet < 0 ? -closingNet : 0,
        // Kept for the readers that still show one pair of columns.
        debit: movement.debit,
        credit: movement.credit,
        balance: closingNet,
      };
    })
    .filter((row) => row.openingDebit || row.openingCredit || row.movementDebit || row.movementCredit || row.closingDebit || row.closingCredit)
    .sort((a, b) => a.code.localeCompare(b.code));

  const sum = (pick: (row: (typeof rows)[number]) => number) => round(rows.reduce((total, row) => total + pick(row), 0));
  const totalDebit = sum((row) => row.movementDebit);
  const totalCredit = sum((row) => row.movementCredit);

  return NextResponse.json({
    companyId,
    period: { preset: period.preset, from: period.from, to: period.to, label: periodLabel(period), openingIncluded: includeOpening },
    rows,
    totals: {
      openingDebit: sum((row) => row.openingDebit),
      openingCredit: sum((row) => row.openingCredit),
      movementDebit: totalDebit,
      movementCredit: totalCredit,
      closingDebit: sum((row) => row.closingDebit),
      closingCredit: sum((row) => row.closingCredit),
    },
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) < 0.005,
    difference: round(totalDebit - totalCredit),
  });
}

export const GET = withApiErrors(GET__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
