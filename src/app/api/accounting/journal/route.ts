import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveCompanyId } from "@/lib/company-scope";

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

  const [total, entries] = await Promise.all([
    prisma.journalEntry.count({ where: { companyId } }),
    prisma.journalEntry.findMany({
      where: { companyId },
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
  ]);

  return NextResponse.json({
    page,
    pageSize,
    total,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    entries: entries.map((entry) => ({
      ...entry,
      totalDebit: Math.round(entry.items.reduce((s, i) => s + i.debit, 0) * 100) / 100,
      totalCredit: Math.round(entry.items.reduce((s, i) => s + i.credit, 0) * 100) / 100,
    })),
  });
}

export const GET = withApiErrors(GET__raw);
