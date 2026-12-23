import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { renderVoucherHtml, type VoucherDirection, type VoucherPrintSize } from "@/lib/voucher-print";

/**
 * One voucher, printed as a document.
 *
 * The screen used to print itself: the app header, the empty form and the
 * buttons, and never the voucher. This returns the voucher on its own, so the
 * paper is something an accountant can sign and file.
 */
const PARTY_LABELS: Record<string, string> = {
  CUSTOMER: "عميل",
  SUPPLIER: "مورد",
  EMPLOYEE: "موظف",
  INVESTOR: "مستثمر",
  CONTRACT: "عقد",
  EXPENSE_CATEGORY: "مصروف",
  OTHER: "أخرى",
};

async function GET__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const url = new URL(request.url);
  const size: VoucherPrintSize = url.searchParams.get("size") === "receipt" ? "receipt" : "a4";
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const tx = await prisma.treasuryTransaction.findUnique({
    where: { id },
    include: {
      treasury: { select: { name: true } },
      company: { select: { id: true, name: true, nameAr: true, address: true, phone: true, taxNumber: true, logoUrl: true } },
      customer: { select: { name: true } },
      supplier: { select: { name: true } },
      employee: { select: { fullName: true, fullNameAr: true } },
      investor: { select: { name: true } },
      contract: { select: { contractNumber: true, customer: { select: { name: true } } } },
      expenseCategory: { select: { name: true } },
      createdByUser: { select: { name: true } },
    },
  });
  if (!tx) {
    return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
  }

  // The voucher's company, or the shared treasury's company-less case: a
  // voucher on the main treasury belongs to nobody, and only a reader who may
  // see every company can print it.
  if (tx.companyId && !canViewCompanyReport(user as CompanyScopedActor, tx.companyId)) {
    return NextResponse.json({ error: "هذا الإذن يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const partyName =
    tx.customer?.name ||
    tx.supplier?.name ||
    tx.employee?.fullNameAr ||
    tx.employee?.fullName ||
    tx.investor?.name ||
    tx.contract?.customer?.name ||
    (tx.contract ? `عقد ${tx.contract.contractNumber}` : "") ||
    tx.expenseCategory?.name ||
    "";

  const partyLabel = [
    PARTY_LABELS[tx.partyType] ?? "",
    tx.contract ? `عقد ${tx.contract.contractNumber}` : "",
    tx.expenseCategory?.name ?? "",
  ]
    .filter(Boolean)
    .join(" · ");

  const beneficiaryCompany = tx.beneficiaryCompanyId
    ? await prisma.company.findUnique({
        where: { id: tx.beneficiaryCompanyId },
        select: { name: true, nameAr: true },
      })
    : null;

  const direction: VoucherDirection = tx.direction === "IN" ? "RECEIPT" : "PAYMENT";

  const html = renderVoucherHtml({
    lang,
    size,
    direction,
    voucherNumber: tx.voucherNumber,
    date: tx.transactionDate,
    company: tx.company,
    treasuryName: tx.treasury?.name ?? "",
    partyLabel,
    partyName,
    amount: Number(tx.amount ?? 0),
    // The sheet carries its own label per language («ج.م» in Arabic, «EGP» in
    // English). Passing the stored code printed «EGP» next to «ج.م» on the same
    // Arabic voucher, so only a genuinely different currency is passed through.
    currency: tx.currency && tx.currency !== "EGP" ? tx.currency : undefined,
    description: tx.description ?? "",
    status: tx.status ?? undefined,
    createdByName: tx.createdByUser?.name ?? null,
    reversed: Boolean(tx.isDeleted) || Boolean(tx.reversedTransactionId),
    beneficiaryCompany: beneficiaryCompany
      ? (lang === "en" ? beneficiaryCompany.name : beneficiaryCompany.nameAr || beneficiaryCompany.name)
      : null,
  });

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withApiErrors(GET__raw);
