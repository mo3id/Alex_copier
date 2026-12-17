import { withApiErrors } from "@/lib/api-errors";
import { zeroOwnershipWarning } from "@/lib/investor-warnings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { buildInvestorStatement } from "@/lib/investor-statement";
import { ensureDefaultTreasury, postTreasuryTransaction } from "@/lib/treasury";
import { canActInTreasuryCompany, type CompanyScopedActor } from "@/lib/company-scope";

export const dynamic = "force-dynamic";

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? parseFloat(value) : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const { id } = await params;
    const investor = await prisma.investor.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, name: true, nameAr: true } },
        distributions: {
          include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
          orderBy: { createdAt: "desc" },
        },
        treasuryTransactions: {
          where: { status: "POSTED" },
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
            treasury: { select: { id: true, name: true, type: true } },
            createdAt: true,
          },
          orderBy: { transactionDate: "desc" },
        },
      },
    });

    if (!investor) {
      return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActInTreasuryCompany(user as CompanyScopedActor, investor.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const statement = buildInvestorStatement(
      {
        ...investor,
        companyName: investor.company?.nameAr || investor.company?.name || null,
      },
      investor.distributions,
      investor.treasuryTransactions,
    );

    return NextResponse.json({
      ...investor,
      totalProfits: statement.totalProfits,
      totalPaid: statement.totalPaid,
      profitBalance: statement.balance,
      lastPaymentDate: statement.lastPaymentDate,
      lastPaymentAmount: statement.lastPaymentAmount,
      statement,
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("investors", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }

    const { id } = await params;
    const body = await request.json();

    // Build a whitelist; email is intentionally NOT editable (no email feature).
    const data: Record<string, unknown> = {};

    if (body.name !== undefined) {
      if (typeof body.name !== "string" || body.name.trim() === "") {
        return NextResponse.json({ error: "اسم المستثمر مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
      }
      data.name = body.name.trim();
    }
    if (body.phone !== undefined) data.phone = body.phone != null && String(body.phone).trim() !== "" ? String(body.phone).trim() : null;
    if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
    if (body.investedAmount !== undefined) data.investedAmount = Math.max(0, num(body.investedAmount, 0));
    if (body.monthlyProfit !== undefined) data.monthlyProfit = Math.max(0, num(body.monthlyProfit, 0));

    if (body.ownershipPct !== undefined) {
      if (body.ownershipPct === null || String(body.ownershipPct).trim() === "") {
        data.ownershipPct = null; // optional
      } else {
        const pct = num(body.ownershipPct, NaN);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          return NextResponse.json({ error: "نسبة الملكية يجب أن تكون بين 0 و 100", code: "INVALID_OWNERSHIP" }, { status: 400 });
        }
        data.ownershipPct = pct;
      }
    }

    if (body.companyId !== undefined) {
      const companyId = body.companyId != null ? String(body.companyId) : "";
      if (!companyId) {
        return NextResponse.json({ error: "لازم تحدد الشركة اللي المستثمر تابع ليها", code: "COMPANY_REQUIRED" }, { status: 400 });
      }
      const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
      data.companyId = companyId;
    }

    const currentInvestor = await prisma.investor.findUnique({
      where: { id },
      select: { id: true, name: true, companyId: true, investedAmount: true, monthlyProfit: true, ownershipPct: true },
    });
    if (!currentInvestor) return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, currentInvestor.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (data.companyId && data.companyId !== currentInvestor.companyId) {
      const [distCount, txCount] = await Promise.all([
        prisma.investorDistribution.count({ where: { investorId: id } }),
        prisma.treasuryTransaction.count({ where: { investorId: id, status: "POSTED", isDeleted: false } }),
      ]);
      if (distCount > 0 || txCount > 0) {
        return NextResponse.json(
          { error: "لا يمكن تغيير شركة مستثمر لديه توزيعات أرباح أو سندات خزينة", code: "INVESTOR_HAS_HISTORY" },
          { status: 400 },
        );
      }
    }
    const checkOwnership = data.ownershipPct !== undefined ? data.ownershipPct : currentInvestor.ownershipPct;
    if (typeof checkOwnership === "number" && checkOwnership > 0) {
      const targetCompanyId = String(data.companyId ?? currentInvestor.companyId);
      const existingSum = await prisma.investor.aggregate({
        where: { companyId: targetCompanyId, isActive: true, id: { not: id } },
        _sum: { ownershipPct: true },
      });
      const nextTotal = Number(((existingSum._sum.ownershipPct ?? 0) + checkOwnership).toFixed(4));
      if (nextTotal > 100) {
        return NextResponse.json(
          { error: `مجموع نسب الملكية في الشركة (${nextTotal}%) يتجاوز 100%`, code: "OWNERSHIP_EXCEEDS_100" },
          { status: 400 },
        );
      }
    }
    if (typeof data.companyId === "string" && !canActInTreasuryCompany(actor as CompanyScopedActor, data.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    const effectiveMonthlyProfit = Number(data.monthlyProfit ?? currentInvestor.monthlyProfit);
    const effectiveOwnership = data.ownershipPct !== undefined ? data.ownershipPct : currentInvestor.ownershipPct;
    if (effectiveMonthlyProfit > 0 && !(typeof effectiveOwnership === "number" && effectiveOwnership > 0)) {
      return NextResponse.json({ error: "لازم تحدد نسبة ملكية أكبر من صفر لاحتساب الأرباح الشهرية", code: "OWNERSHIP_REQUIRED_FOR_PROFIT" }, { status: 400 });
    }
    if (body.investedAmount !== undefined) {
      const nextCapital = num(body.investedAmount, NaN);
      if (!Number.isFinite(nextCapital) || nextCapital < Number(currentInvestor.investedAmount)) {
        return NextResponse.json({ error: "لا يمكن تخفيض رأس المال بدون سند صرف من الخزينة", code: "CAPITAL_REDUCTION_REQUIRES_REFUND" }, { status: 400 });
      }
      data.investedAmount = nextCapital;
    }

    // Same explicit opt-out as create: historical capital may not have passed
    // through the treasury, so the caller can record it without a receipt.
    const postCapitalReceipt = body.postCapitalReceipt !== false;

    const investor = await prisma.$transaction(async (tx) => {
      const nextCapital = Number(data.investedAmount ?? currentInvestor.investedAmount);
      const additionalCapital = Number((nextCapital - Number(currentInvestor.investedAmount)).toFixed(2));
      if (additionalCapital > 0 && postCapitalReceipt) {
        const companyId = String(data.companyId ?? currentInvestor.companyId);
        if (companyId !== currentInvestor.companyId) {
          throw Object.assign(new Error("Company cannot change while posting an investor capital contribution"), { code: "CAPITAL_COMPANY_MISMATCH" });
        }
        const treasury = await ensureDefaultTreasury(tx, companyId);
        await postTreasuryTransaction(tx, {
          companyId,
          treasuryId: treasury.id,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: additionalCapital,
          description: `مساهمة إضافية في رأس المال (${currentInvestor.name})`,
          partyType: "INVESTOR",
          investorId: id,
          createdBy: actor.id,
          skipSideEffects: true,
        });
      }
      return tx.investor.update({
        where: { id },
        data,
        include: { company: { select: { id: true, name: true, nameAr: true } } },
      });
    });

    const warnings = investor.ownershipPct === 0 ? [zeroOwnershipWarning()] : [];
    return NextResponse.json(warnings.length ? { ...investor, warnings } : investor);
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "CAPITAL_COMPANY_MISMATCH") {
      return NextResponse.json(
        { error: "لا يمكن تغيير شركة المستثمر أثناء تسجيل مساهمة رأس مال جديدة", code: "CAPITAL_COMPANY_MISMATCH" },
        { status: 400 },
      );
    }
    console.error("[investors] PUT failed:", error);
    return NextResponse.json({ error: "تعذر تحديث بيانات المستثمر" }, { status: 500 });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("investors", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }

    const { id } = await params;

    const existing = await prisma.investor.findUnique({
      where: { id },
      select: { id: true, name: true, companyId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    // Check for distributions
    const distCount = await prisma.investorDistribution.count({
      where: { investorId: id },
    });

    if (distCount > 0) {
      return NextResponse.json(
        { error: `لا يمكن حذف المستثمر لأنه مرتبط بـ ${distCount} توزيعة`, code: "HAS_DISTRIBUTIONS" },
        { status: 400 }
      );
    }

    // Posted treasury movements (capital contribution, profit payments, refunds)
    // are accounting records. Deleting the investor would orphan them and break
    // the treasury/investor statement, so the record is blocked instead.
    const posted = await prisma.treasuryTransaction.aggregate({
      where: { investorId: id, status: "POSTED" },
      _count: { _all: true },
      _sum: { amount: true },
    });
    const postedCount = posted._count._all;
    if (postedCount > 0) {
      const postedTotal = Number(posted._sum.amount ?? 0);
      return NextResponse.json(
        {
          error: `لا يمكن حذف المستثمر "${existing.name}" لوجود ${postedCount} حركة خزينة مرحّلة بإجمالي ${postedTotal.toLocaleString("ar-EG")} ج.م. أوقف المستثمر (غير نشط) بدل الحذف.`,
          code: "HAS_POSTED_TREASURY",
          postedCount,
          postedTotal,
        },
        { status: 400 }
      );
    }

    await prisma.investor.delete({ where: { id } });
    return NextResponse.json({ message: "Investor deleted" });
  } catch (error) {
    console.error("Failed to delete investor:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
