import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { renderVoucherHtml } from "@/lib/voucher-print";

/**
 * One expense, printed as a payment voucher.
 *
 * The expense print link went to /print/expense/<id>, which forwarded here — and
 * this route did not exist, so the page answered 404 with «تعذر تجهيز مستند
 * الطباعة» while every other print route worked. The sheet is the same payment
 * voucher the treasury prints, filled from the expense: the category is the
 * party, the treasury is the box the money left, and the description is the
 * expense's own.
 */
async function GET__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("finance");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const expense = await prisma.expense.findUnique({
    where: { id },
    include: {
      treasury: { select: { name: true } },
      company: { select: { id: true, name: true, nameAr: true, address: true, phone: true, taxNumber: true, logoUrl: true } },
      payer: { select: { name: true } },
      expenseCategory: { select: { name: true } },
    },
  });
  if (!expense) {
    return NextResponse.json(
      { error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  // The expense belongs to a company; a reader who may not see that company must
  // not print its sheet.
  if (expense.companyId && !canViewCompanyReport(user as CompanyScopedActor, expense.companyId)) {
    return NextResponse.json({ error: "هذا المصروف يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const html = renderVoucherHtml({
    lang,
    size: "a4",
    direction: "PAYMENT",
    voucherNumber: expense.id.slice(-8).toUpperCase(),
    date: expense.date,
    company: expense.company,
    treasuryName: expense.treasury?.name ?? "",
    partyLabel: lang === "en" ? "Expense category" : "تصنيف المصروف",
    partyName: expense.expenseCategory?.name ?? expense.category ?? "",
    amount: Number(expense.amount ?? 0),
    description: expense.description ?? "",
    createdByName: expense.payer?.name ?? null,
  });

  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const GET = withApiErrors(GET__raw);
