import { withApiErrors } from "@/lib/api-errors";
import { zeroOwnershipWarning } from "@/lib/investor-warnings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { buildInvestorStatement } from "@/lib/investor-statement";
import { ensureDefaultTreasury, postTreasuryTransaction } from "@/lib/treasury";
import { canActInTreasuryCompany, reportCompanyIds, type CompanyScopedActor } from "@/lib/company-scope";

export const dynamic = "force-dynamic";

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? parseFloat(value) : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function GET__raw() {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }
    const allowedCompanyIds = reportCompanyIds(user as CompanyScopedActor);
    const investors = await prisma.investor.findMany({
      where: allowedCompanyIds === null ? undefined : { companyId: { in: allowedCompanyIds } },
      include: {
        distributions: {
          include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
          orderBy: { createdAt: "desc" },
        },
        company: { select: { id: true, name: true, nameAr: true } },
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
      orderBy: { createdAt: "desc" },
    });
    const enriched = investors.map((inv) => {
      const statement = buildInvestorStatement(
        {
          ...inv,
          companyName: inv.company?.nameAr || inv.company?.name || null,
        },
        inv.distributions,
        inv.treasuryTransactions,
      );
      return {
        ...inv,
        totalProfits: statement.totalProfits,
        totalPaid: statement.totalPaid,
        profitBalance: statement.balance,
        lastPaymentDate: statement.lastPaymentDate,
        lastPaymentAmount: statement.lastPaymentAmount,
      };
    });
    return NextResponse.json(enriched);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const body = await request.json();

    // name required
    if (typeof body.name !== "string" || body.name.trim() === "") {
      return NextResponse.json({ error: "اسم المستثمر مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    // company required + must exist
    const companyId = body.companyId != null ? String(body.companyId) : "";
    if (!companyId) {
      return NextResponse.json({ error: "لازم تحدد الشركة اللي المستثمر تابع ليها", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    // ownershipPct optional; if present must be a valid non-negative number
    let ownershipPct: number | null = null;
    if (body.ownershipPct !== undefined && body.ownershipPct !== null && String(body.ownershipPct).trim() !== "") {
      ownershipPct = num(body.ownershipPct, NaN);
      if (!Number.isFinite(ownershipPct) || ownershipPct < 0 || ownershipPct > 100) {
        return NextResponse.json({ error: "نسبة الملكية يجب أن تكون بين 0 و 100", code: "INVALID_OWNERSHIP" }, { status: 400 });
      }
      if (ownershipPct > 0) {
        const existingSum = await prisma.investor.aggregate({
          where: { companyId, isActive: true },
          _sum: { ownershipPct: true },
        });
        const nextTotal = Number(((existingSum._sum.ownershipPct ?? 0) + ownershipPct).toFixed(4));
        if (nextTotal > 100) {
          return NextResponse.json(
            { error: `مجموع نسب الملكية في الشركة (${nextTotal}%) يتجاوز 100%`, code: "OWNERSHIP_EXCEEDS_100" },
            { status: 400 },
          );
        }
      }
    }

    // NOTE: email intentionally NOT accepted/used (requirement: no email).
    const investedAmount = Math.max(0, num(body.investedAmount, 0));
    const monthlyProfit = Math.max(0, num(body.monthlyProfit, 0));
    if (monthlyProfit > 0 && !(ownershipPct && ownershipPct > 0)) {
      return NextResponse.json({ error: "لازم تحدد نسبة ملكية أكبر من صفر لاحتساب الأرباح الشهرية", code: "OWNERSHIP_REQUIRED_FOR_PROFIT" }, { status: 400 });
    }
    const investor = await prisma.$transaction(async (tx) => {
      const created = await tx.investor.create({
        data: {
          name: body.name.trim(),
          phone: body.phone != null && String(body.phone).trim() !== "" ? String(body.phone).trim() : null,
          companyId,
          investedAmount,
          ownershipPct,
          monthlyProfit,
        },
        include: { distributions: true, company: { select: { id: true, name: true, nameAr: true } } },
      });
      // Creating the record with capital posts a receipt voucher so the money
      // shows in the treasury. Historical capital that never passed through the
      // treasury can skip it explicitly.
      const postCapitalReceipt = body.postCapitalReceipt !== false;
      if (investedAmount > 0 && postCapitalReceipt) {
        const treasury = await ensureDefaultTreasury(tx, companyId);
        await postTreasuryTransaction(tx, {
          companyId,
          treasuryId: treasury.id,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: investedAmount,
          description: `مساهمة رأس مال (${created.name})`,
          partyType: "INVESTOR",
          investorId: created.id,
          createdBy: actor.id,
          skipSideEffects: true,
        });
      }
      return created;
    });
    const warnings = ownershipPct === 0 ? [zeroOwnershipWarning()] : [];
    return NextResponse.json(warnings.length ? { ...investor, warnings } : investor, { status: 201 });
  } catch (error) {
    console.error("[investors] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
