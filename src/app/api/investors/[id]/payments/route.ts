import { withApiErrors, authFailure } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction, canPerformAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, reportCompanyIds, type CompanyScopedActor } from "@/lib/company-scope";
import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";
import { activeNonReversedInvestorTxs, buildInvestorStatement } from "@/lib/investor-statement";


const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: "كاش",
  BANK_TRANSFER: "تحويل بنكي",
  BANK: "تحويل بنكي",
  CHEQUE: "شيك",
  CHECK: "شيك",
  CARD: "بطاقة",
  WALLET: "محفظة إلكترونية",
  كاش: "كاش",
  "تحويل بنكي": "تحويل بنكي",
  شيك: "شيك",
  بطاقة: "بطاقة",
};

function paymentMethodLabel(method: string | null | undefined): string | null {
  const raw = method?.trim();
  if (!raw) return null;
  return PAYMENT_METHOD_LABELS[raw] ?? raw;
}

function buildInvestorPaymentDescription(params: {
  investorName: string;
  paymentMethod?: string | null;
  docNumber?: string | null;
  notes?: string | null;
}): string {
  const parts: string[] = [`صرف دفعة أرباح للمستثمر ${params.investorName}`];
  const method = paymentMethodLabel(params.paymentMethod);
  if (method && method !== "كاش") parts.push(`(${method})`);
  const doc = params.docNumber?.trim();
  if (doc) parts.push(`مرجع: ${doc}`);
  const notes = params.notes?.trim();
  if (notes) parts.push(notes);
  return parts.join(" — ");
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const allowedCompanyIds = reportCompanyIds(user as CompanyScopedActor);
    const txs = await prisma.treasuryTransaction.findMany({
      where: {
        investorId: id,
        partyType: "INVESTOR",
        status: "POSTED",
        ...(allowedCompanyIds === null ? {} : { companyId: { in: allowedCompanyIds } }),
      },
      include: {
        company: { select: { id: true, name: true, nameAr: true } },
        treasury: { select: { id: true, name: true, code: true, type: true } },
      },
      orderBy: { transactionDate: "desc" },
    });

    const activeOut = activeNonReversedInvestorTxs(txs).filter(
      (t) => t.direction === "OUT" || t.voucherType === "PAYMENT",
    );

    return NextResponse.json(activeOut);
  } catch (error) {
    console.error("[investor-payments] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();
    const {
      amount,
      paymentDate,
      paymentMethod,
      docNumber,
      notes,
      companyId: requestedCompanyId,
      treasuryId: requestedTreasuryId,
      clientRequestId,
      // Deliberately NOT read from the body: whether a payment may push a
      // treasury below zero is a treasury right, not something the caller
      // asserts about itself. It is resolved from the actor's permissions
      // below, so a direct call cannot talk its way past the balance rule.
      allowNegativeOverride: _requestedAllowNegativeOverride,
    } = body;

    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const investor = await prisma.investor.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        companyId: true,
        isActive: true,
        investedAmount: true,
        monthlyProfit: true,
        createdAt: true,
      },
    });
    if (!investor) {
      return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!investor.isActive) {
      return NextResponse.json({ error: "المستثمر غير نشط", code: "INVESTOR_INACTIVE" }, { status: 400 });
    }

    const resolvedCompanyId =
      (typeof requestedCompanyId === "string" && requestedCompanyId) || investor.companyId || null;

    if (!resolvedCompanyId) {
      return NextResponse.json(
        { error: "يجب تحديد الشركة التابعة لها الدفعة", code: "COMPANY_REQUIRED" },
        { status: 400 },
      );
    }
    if (investor.companyId && resolvedCompanyId !== investor.companyId) {
      return NextResponse.json(
        { error: "المستثمر لا يتبع الشركة المختارة", code: "INVESTOR_COMPANY_MISMATCH" },
        { status: 400 },
      );
    }
    if (!canActInTreasuryCompany(actor, resolvedCompanyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية الصرف على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }

    // The permission alone no longer waves a payment through an empty treasury:
    // the user has to accept the overdraft and write why.
    const overdraft = readOverdraftConfirmation(body);
    const allowNegativeOverride = false;

    const payDate = paymentDate ? new Date(paymentDate) : new Date();
    if (Number.isNaN(payDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الدفعة غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }

    // Paying more than the investor is owed turns the excess into an advance.
    // The UI asked the user first, but the API is the boundary: without this
    // flag the request is refused, so a direct call cannot quietly pay out more
    // than the statement supports.
    const distributions = await prisma.investorDistribution.findMany({
      where: { investorId: id },
      include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
    });
    const postedTxs = await prisma.treasuryTransaction.findMany({
      where: { investorId: id, status: "POSTED" },
      select: {
        id: true,
        voucherNumber: true,
        voucherType: true,
        direction: true,
        amount: true,
        transactionDate: true,
        description: true,
        status: true,
        reversedTransactionId: true,
        treasuryId: true,
        createdAt: true,
      },
    });
    const statement = buildInvestorStatement(
      {
        ...investor,
        companyName: null,
      },
      distributions,
      postedTxs,
      payDate,
    );
    const dueBalance = Number(statement.balance) || 0;
    const overage = Math.round((paymentAmount - dueBalance) * 100) / 100;
    if (overage > 0.005 && body.confirmAdvance !== true) {
      return NextResponse.json(
        {
          error: `المبلغ (${formatNumberAr(paymentAmount)} ج.م) أكبر من المستحق للمستثمر (${formatNumberAr(dueBalance)} ج.م). الفرق ${formatNumberAr(overage)} ج.م هيتحسب دفعة مقدمة — أكّد المتابعة كدفعة مقدمة.`,
          code: "ADVANCE_CONFIRMATION_REQUIRED",
          dueBalance,
          overage,
        },
        { status: 409 },
      );
    }

    const description = buildInvestorPaymentDescription({
      investorName: investor.name,
      paymentMethod: typeof paymentMethod === "string" ? paymentMethod : null,
      docNumber: typeof docNumber === "string" ? docNumber : null,
      notes: typeof notes === "string" ? notes : null,
    });

    const created = await auditTransaction(
      async (tx) => {
        let resolvedTreasuryId =
          typeof requestedTreasuryId === "string" && requestedTreasuryId ? requestedTreasuryId : null;
        resolvedTreasuryId = await validateTreasuryForCompany(tx, resolvedTreasuryId, resolvedCompanyId);
        if (!resolvedTreasuryId) {
          const def = await ensureDefaultTreasury(tx, resolvedCompanyId);
          resolvedTreasuryId = def.id;
        }

        return postTreasuryTransaction(tx, {
          companyId: resolvedCompanyId,
          treasuryId: resolvedTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: paymentAmount,
          transactionDate: payDate,
          description,
          partyType: "INVESTOR",
          investorId: id,
          createdBy: actor.id,
          clientRequestId: typeof clientRequestId === "string" ? clientRequestId : null,
          allowNegativeOverride,
          ...overdraft,
        });
      },
      { timeout: 20000 },
    );

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[investor-payments] POST failed:", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
