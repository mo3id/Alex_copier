import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";
import { periodLabel, periodWhere, resolvePeriod } from "@/lib/accounting/period-range";

/**
 * What each company's own treasury did in a period.
 *
 * Every company keeps its own box, and the money that leaves it for the shared
 * box (المهندس رضا) is the figure the owner asks about at month end: the company
 * earned, it transferred the cash out, and the month's commitments — the
 * investor's monthly profit, payroll, the utilities — still have to be paid from
 * somewhere. The report answers that with the treasury's own movements, never
 * with a computed guess: opening, in, out, transfers to and from the shared box,
 * closing, then the monthly commitments beside them.
 */
const SHARED_TREASURY_NAME = /رضا|رئيسية/;

async function GET__raw(request: Request) {
  const actor = await requirePageAccess("treasury");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { searchParams } = new URL(request.url);
  const companyId = resolveCompanyId(actor, searchParams.get("companyId"));
  const period = resolvePeriod(searchParams);
  const range = periodWhere(period);
  const monthRange = periodWhere({ preset: "thisMonth", from: null, to: null });

  const companies = await prisma.company.findMany({
    where: companyId ? { id: companyId } : {},
    select: { id: true, name: true, nameAr: true },
    orderBy: { name: "asc" },
  });

  const treasuries = await prisma.treasury.findMany({
    where: { companyId: { in: companies.map((c) => c.id) } },
    select: { id: true, name: true, companyId: true, openingBalance: true, currentBalance: true },
  });
  const shared = await prisma.treasury.findMany({
    where: { companyId: null },
    select: { id: true, name: true },
  });
  const sharedIds = new Set(shared.filter((t) => SHARED_TREASURY_NAME.test(t.name)).map((t) => t.id));

  const round = (value: number) => Math.round(value * 100) / 100;

  interface CompanyTreasuryRow {
    companyId: string;
    company: string;
    treasury: string;
    opening: number;
    incoming: number;
    outgoing: number;
    toShared: number;
    fromShared: number;
    closing: number;
    transfersToShared: { period: number; month: number; allTime: number };
    commitments: { investorProfit: number; payroll: number; expenses: number };
  }
  const rows: CompanyTreasuryRow[] = [];
  for (const company of companies) {
    const boxes = treasuries.filter((t) => t.companyId === company.id);
    const boxIds = boxes.map((b) => b.id);

    const movements = await prisma.treasuryTransaction.findMany({
      where: { treasuryId: { in: boxIds }, isDeleted: false, status: "POSTED" },
      select: { treasuryId: true, direction: true, amount: true, transactionDate: true, transferGroupId: true },
    });
    const inPeriod = movements.filter(
      (m) => (!range?.gte || m.transactionDate >= range.gte) && (!range?.lte || m.transactionDate <= range.lte),
    );

    // A transfer to the shared box is one leg in the company's box and the
    // matching leg in the shared one; the company's own leg is the transfer.
    const transferGroups = new Set(
      inPeriod.filter((m) => m.transferGroupId).map((m) => m.transferGroupId as string),
    );
    const sharedLegs = transferGroups.size
      ? await prisma.treasuryTransaction.findMany({
          where: { transferGroupId: { in: [...transferGroups] }, treasuryId: { in: [...sharedIds] } },
          select: { transferGroupId: true, direction: true },
        })
      : [];
    const groupsToShared = new Set(sharedLegs.map((leg) => leg.transferGroupId as string));

    let incoming = 0;
    let outgoing = 0;
    let toShared = 0;
    let fromShared = 0;
    for (const movement of inPeriod) {
      if (movement.direction === "IN") incoming += movement.amount;
      else outgoing += movement.amount;
      if (movement.transferGroupId && groupsToShared.has(movement.transferGroupId)) {
        if (movement.direction === "OUT") toShared += movement.amount;
        else fromShared += movement.amount;
      }
    }

    const allTime = movements.reduce(
      (total, movement) => total + (movement.transferGroupId && groupsToShared.has(movement.transferGroupId) && movement.direction === "OUT" ? movement.amount : 0),
      0,
    );
    const monthToShared = movements
      .filter((m) => monthRange && (!monthRange.gte || m.transactionDate >= monthRange.gte))
      .reduce(
        (total, movement) => total + (movement.transferGroupId && groupsToShared.has(movement.transferGroupId) && movement.direction === "OUT" ? movement.amount : 0),
        0,
      );

    // Opening is what the box actually held when the period began: the balance
    // it was created with plus every movement before `from`. Deriving it
    // backwards from today's balance (closing − in + out) read the statement
    // upside down for any period that does not end today — June opened with a
    // 300 that never existed, and a 2030 period opened with a million — and it
    // only looked right for the current month. Closing then follows from the
    // opening and the period's own movement.
    const periodStart = range?.gte;
    const beforeFrom = periodStart
      ? movements.filter((movement) => movement.transactionDate < periodStart)
      : [];
    const opening = round(
      boxes.reduce((total, box) => total + Number(box.openingBalance ?? 0), 0) +
        beforeFrom.reduce(
          (total, movement) => total + (movement.direction === "IN" ? movement.amount : -movement.amount),
          0,
        ),
    );
    const closing = round(opening + incoming - outgoing);

    const [investorProfit, payroll, expenses] = await Promise.all([
      prisma.investor.aggregate({ where: { companyId: company.id, isActive: true }, _sum: { monthlyProfit: true } }),
      prisma.payrollRun.aggregate({
        where: { companyId: company.id, ...(monthRange?.gte ? { createdAt: { gte: monthRange.gte } } : {}) },
        _sum: { totalNet: true },
      }),
      prisma.expense.aggregate({
        where: { companyId: company.id, ...(range ? { date: range } : {}) },
        _sum: { amount: true },
      }),
    ]);

    rows.push({
      companyId: company.id,
      company: company.nameAr || company.name,
      treasury: boxes.map((b) => b.name).join("، "),
      opening,
      incoming: round(incoming),
      outgoing: round(outgoing),
      toShared: round(toShared),
      fromShared: round(fromShared),
      closing,
      transfersToShared: { period: round(toShared), month: round(monthToShared), allTime: round(allTime) },
      commitments: {
        investorProfit: round(investorProfit._sum.monthlyProfit ?? 0),
        payroll: round(payroll._sum?.totalNet ?? 0),
        expenses: round(expenses._sum.amount ?? 0),
      },
    });
  }

  const total = (pick: (row: (typeof rows)[number]) => number) => round(rows.reduce((sum, row) => sum + pick(row), 0));

  return NextResponse.json({
    period: { preset: period.preset, from: period.from, to: period.to, label: periodLabel(period) },
    sharedTreasuries: shared.map((t) => ({ id: t.id, name: t.name })),
    rows,
    totals: {
      opening: total((r) => r.opening),
      incoming: total((r) => r.incoming),
      outgoing: total((r) => r.outgoing),
      toShared: total((r) => r.toShared),
      fromShared: total((r) => r.fromShared),
      closing: total((r) => r.closing),
      investorProfit: total((r) => r.commitments.investorProfit),
      payroll: total((r) => r.commitments.payroll),
      expenses: total((r) => r.commitments.expenses),
    },
  });
}

export const GET = withApiErrors(GET__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
