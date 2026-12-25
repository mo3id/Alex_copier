import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { renderVoucherHtml, type VoucherPrintSize } from "@/lib/voucher-print";

/**
 * One settlement, printed as a document.
 *
 * A settlement is money a person collects or hands over and signs for, like a
 * voucher — but it had no print at all, so the only copy was the screen. It now
 * prints on the same sheet as the cash vouchers: the company's letterhead, the
 * number and date, who paid whom, the amount, the reason, the direction and the
 * signature lines.
 */
const DIRECTION_LABELS: Record<string, { ar: string; en: string }> = {
  ADDITION: { ar: "إضافة (مبلغ داخل)", en: "Addition (money in)" },
  SUBTRACTION: { ar: "خصم (مبلغ خارج)", en: "Deduction (money out)" },
};

const METHOD_LABELS: Record<string, { ar: string; en: string }> = {
  CASH: { ar: "نقدي", en: "Cash" },
  BANK: { ar: "بنكي", en: "Bank" },
  CHEQUE: { ar: "شيك", en: "Cheque" },
  CARD: { ar: "بطاقة", en: "Card" },
  WALLET: { ar: "محفظة إلكترونية", en: "Wallet" },
};

async function GET__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("settlements");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const url = new URL(request.url);
  const size: VoucherPrintSize = url.searchParams.get("size") === "receipt" ? "receipt" : "a4";
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const settlement = await prisma.settlement.findUnique({
    where: { id },
    include: {
      company: { select: { name: true, nameAr: true, address: true, phone: true, taxNumber: true, logoUrl: true } },
      treasury: { select: { name: true } },
      customer: { select: { name: true } },
      engineer: { select: { name: true } },
      collector: { select: { name: true } },
      verifier: { select: { name: true } },
      treasuryTransaction: { select: { voucherNumber: true } },
    },
  });

  if (!settlement) {
    return NextResponse.json({ error: "التسوية غير موجودة", code: "SETTLEMENT_NOT_FOUND" }, { status: 404 });
  }
  if (!canViewCompanyReport(user, settlement.companyId)) {
    return NextResponse.json({ error: "هذه التسوية تخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const partyName = settlement.customer?.name ?? settlement.engineer?.name ?? "—";
  const direction = DIRECTION_LABELS[settlement.direction]?.[lang] ?? String(settlement.direction);
  const method = METHOD_LABELS[settlement.paymentMethod]?.[lang] ?? String(settlement.paymentMethod);

  const html = renderVoucherHtml({
    lang,
    size,
    // A settlement moves money in or out; the sheet's party line follows it.
    direction: settlement.direction === "ADDITION" ? "RECEIPT" : "PAYMENT",
    titleOverride: { ar: "تسوية", en: "Settlement" },
    voucherNumber: settlement.settlementNumber,
    date: settlement.createdAt,
    company: settlement.company,
    treasuryName: settlement.treasury?.name ?? "—",
    partyLabel: settlement.customerId ? (lang === "ar" ? "عميل" : "Customer") : settlement.engineerId ? (lang === "ar" ? "مهندس" : "Engineer") : "",
    partyName,
    amount: Number(settlement.amount),
    description: settlement.reason,
    status: settlement.status,
    createdByName: settlement.collector?.name ?? null,
    extraFields: [
      { label: lang === "ar" ? "نوع التسوية" : "Direction", value: direction },
      { label: lang === "ar" ? "طريقة الدفع" : "Method", value: method },
      { label: lang === "ar" ? "المُحصِّل" : "Collected by", value: settlement.collector?.name ?? "—" },
      ...(settlement.verifier?.name
        ? [{ label: lang === "ar" ? "المُتحقِّق" : "Verified by", value: settlement.verifier.name }]
        : []),
      ...(settlement.treasuryTransaction?.voucherNumber
        ? [{ label: lang === "ar" ? "سند الخزينة" : "Treasury voucher", value: settlement.treasuryTransaction.voucherNumber }]
        : []),
    ],
  });

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}

export const GET = withApiErrors(GET__raw);
