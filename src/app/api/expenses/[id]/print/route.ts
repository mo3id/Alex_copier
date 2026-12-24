import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { renderVoucherHtml } from "@/lib/voucher-print";

/**
 * One expense, printed as its own voucher.
 *
 * The expense screen's print button fetched this path, but the path never
 * existed: every expense print answered 404 and the screen showed «تعذر تجهيز
 * الطباعة». The sheet is the same payment voucher layout the treasury uses, so
 * the paper an accountant files looks like the rest of the vouchers.
 */
async function GET__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("finance");
  if (!user) return authFailure(await requireAuth());

  const { id } = await params;
  const lang = new URL(request.url).searchParams.get("lang") === "en" ? "en" : "ar";

  const expense = await prisma.expense.findUnique({
    where: { id },
    include: {
      company: { select: { id: true, name: true, nameAr: true, address: true, phone: true, taxNumber: true, logoUrl: true } },
      treasury: { select: { name: true } },
      payer: { select: { name: true } },
      expenseCategory: { select: { name: true } },
      treasuryTransaction: { select: { voucherNumber: true, transactionDate: true, status: true } },
    },
  });
  if (!expense) {
    return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
  }
  if (expense.companyId && !canViewCompanyReport(user as CompanyScopedActor, expense.companyId)) {
    return NextResponse.json({ error: "هذا المصروف يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const html = renderVoucherHtml({
    lang,
    size: "a4",
    direction: "PAYMENT",
    voucherNumber: expense.treasuryTransaction?.voucherNumber ?? expense.id.slice(-8).toUpperCase(),
    date: expense.treasuryTransaction?.transactionDate ?? expense.date,
    company: expense.company,
    treasuryName: expense.treasury?.name ?? "",
    partyLabel: expense.expenseCategory?.name ?? expense.category,
    partyName: expense.description,
    amount: Number(expense.amount ?? 0),
    description: [
      expense.description,
      expense.category ? `البند: ${expense.category}` : "",
      expense.accountCode ? `الحساب: ${expense.accountCode}` : "",
    ]
      .filter(Boolean)
      .join(" — "),
    status: expense.treasuryTransaction?.status ?? undefined,
    createdByName: expense.payer?.name ?? null,
  });

  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const GET = withApiErrors(GET__raw);
