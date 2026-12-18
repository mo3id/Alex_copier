import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";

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

  const grouped = await prisma.journalEntryItem.groupBy({
    by: ["accountId"],
    where: { journalEntry: { companyId } },
    _sum: { debit: true, credit: true },
  });

  const accounts = await prisma.account.findMany({
    where: { id: { in: grouped.map((g) => g.accountId) } },
    select: { id: true, code: true, name: true, accountType: true },
  });
  const byId = new Map(accounts.map((a) => [a.id, a]));

  const rows = grouped
    .map((g) => {
      const account = byId.get(g.accountId);
      const debit = Math.round((g._sum.debit ?? 0) * 100) / 100;
      const credit = Math.round((g._sum.credit ?? 0) * 100) / 100;
      const net = Math.round((debit - credit) * 100) / 100;
      return {
        accountId: g.accountId,
        code: account?.code ?? "",
        name: account?.name ?? "",
        accountType: account?.accountType ?? "",
        debit,
        credit,
        // Positive = debit balance, negative = credit balance.
        balance: net,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  const totalDebit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const totalCredit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;

  return NextResponse.json({
    companyId,
    rows,
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) < 0.005,
    difference: Math.round((totalDebit - totalCredit) * 100) / 100,
  });
}

export const GET = withApiErrors(GET__raw);
