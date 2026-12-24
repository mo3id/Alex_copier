import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { egyptDayStart, egyptDayEnd } from "@/lib/datetime";

/**
 * A treasury's statement: what came in, what went out, what the balance was
 * after every movement — for one treasury over one period.
 *
 * The closing balance the statement prints has to be the balance the treasury
 * screen shows, so it is built the same way: the opening balance of the treasury
 * plus every posted movement before the period, then every movement inside it.
 */
async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const treasuryId = searchParams.get("treasuryId");
  if (!treasuryId) {
    return NextResponse.json({ error: "اختار الخزنة الأول.", code: "TREASURY_REQUIRED" }, { status: 400 });
  }

  const treasury = await prisma.treasury.findUnique({
    where: { id: treasuryId },
    select: {
      id: true,
      name: true,
      code: true,
      type: true,
      currency: true,
      openingBalance: true,
      currentBalance: true,
      companyId: true,
      company: { select: { id: true, name: true, nameAr: true } },
    },
  });
  if (!treasury) {
    return NextResponse.json({ error: "الخزنة غير موجودة.", code: "NOT_FOUND" }, { status: 404 });
  }
  if (treasury.companyId && !canViewCompanyReport(user, treasury.companyId)) {
    return NextResponse.json({ error: "الخزنة دي تخص شركة تانية", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const fromRaw = searchParams.get("from");
  const toRaw = searchParams.get("to");
  // Cairo day boundaries: the statement is read in office days, and a movement
  // at 00:57 Cairo on the 25th is stored at 22:57Z on the 24th.
  const from = fromRaw ? egyptDayStart(fromRaw) : null;
  const to = toRaw ? egyptDayEnd(toRaw) : null;
  if ((fromRaw && Number.isNaN(from?.getTime())) || (toRaw && Number.isNaN(to?.getTime()))) {
    return NextResponse.json({ error: "تاريخ غير صالح", code: "INVALID_DATE" }, { status: 400 });
  }

  const beforeFilter = from ? { transactionDate: { lt: from } } : null;
  const beforeRows = beforeFilter
    ? await prisma.treasuryTransaction.findMany({
        where: { treasuryId, status: "POSTED", ...beforeFilter },
        select: { direction: true, amount: true },
      })
    : [];
  const movedBefore = beforeRows.reduce(
    (sum, row) => sum + (row.direction === "IN" ? Number(row.amount) : -Number(row.amount)),
    0,
  );
  const opening = Number(treasury.openingBalance || 0) + movedBefore;

  const rows = await prisma.treasuryTransaction.findMany({
    where: {
      treasuryId,
      status: "POSTED",
      ...(from || to
        ? { transactionDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
    },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      voucherNumber: true,
      voucherType: true,
      direction: true,
      amount: true,
      transactionDate: true,
      description: true,
      partyType: true,
      transferGroupId: true,
      reversedTransactionId: true,
      customer: { select: { name: true } },
      supplier: { select: { name: true } },
      employee: { select: { fullNameAr: true, fullName: true } },
      investor: { select: { name: true } },
      contract: { select: { contractNumber: true } },
      expenseCategory: { select: { name: true } },
      treasury: { select: { id: true, name: true } },
    },
  });

  // A reversal is money moving back, not a row to hide: the statement keeps it
  // and says so, the same way the voucher list does.
  const reversedIds = new Set(
    rows.filter((row) => row.reversedTransactionId).map((row) => row.reversedTransactionId as string),
  );

  let balance = opening;
  let totalIn = 0;
  let totalOut = 0;
  // The statement lists every row, reversals included, because it is the ledger
  // of what happened. These two figures say how much of each total is a voucher
  // that was reversed or a reversal itself, so the reader can tie the statement
  // to the summary screens, which leave the pair out.
  let reversedIn = 0;
  let reversedOut = 0;
  const lines = rows.map((row) => {
    const amount = Number(row.amount) || 0;
    const isIn = row.direction === "IN";
    const isReversalRow = Boolean(row.reversedTransactionId) || reversedIds.has(row.id);
    if (isIn) {
      totalIn += amount;
      if (isReversalRow) reversedIn += amount;
    } else {
      totalOut += amount;
      if (isReversalRow) reversedOut += amount;
    }
    balance += isIn ? amount : -amount;
    const partyName =
      row.customer?.name ||
      row.supplier?.name ||
      row.employee?.fullNameAr ||
      row.employee?.fullName ||
      row.investor?.name ||
      row.expenseCategory?.name ||
      (row.contract?.contractNumber ? `عقد ${row.contract.contractNumber}` : "") ||
      "";
    const kind = row.transferGroupId
      ? isIn
        ? "تحويل داخل"
        : "تحويل خارج"
      : row.voucherType === "RECEIPT"
        ? "استلام"
        : row.voucherType === "PAYMENT"
          ? "صرف"
          : isIn
            ? "وارد"
            : "منصرف";
    return {
      id: row.id,
      date: row.transactionDate,
      kind,
      voucherNumber: row.voucherNumber,
      description: row.description,
      party: partyName,
      in: isIn ? amount : 0,
      out: isIn ? 0 : amount,
      balance,
      reversed: reversedIds.has(row.id),
      isReversal: Boolean(row.reversedTransactionId),
    };
  });

  return NextResponse.json({
    treasury: {
      id: treasury.id,
      name: treasury.name,
      code: treasury.code,
      type: treasury.type,
      currency: treasury.currency,
      company: treasury.company?.nameAr || treasury.company?.name || "لكل الشركات",
    },
    from: fromRaw || null,
    to: toRaw || null,
    opening,
    lines,
    totals: {
      in: totalIn,
      reversedIn: Math.round(reversedIn * 100) / 100,
      reversedOut: Math.round(reversedOut * 100) / 100,
      out: totalOut,
      net: totalIn - totalOut,
      closing: balance,
      count: lines.length,
    },
    treasuryBalance: Number(treasury.currentBalance || 0),
  });
}

export const GET = withApiErrors(GET__raw);
