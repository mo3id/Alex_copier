import { withApiErrors } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";

export const dynamic = "force-dynamic";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("finance");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }
    const { searchParams } = new URL(request.url);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));
    const expenses = await prisma.expense.findMany({
      where: scopeCompanyId ? { companyId: scopeCompanyId } : undefined,
      include: {
        company: true,
        payer: { select: { id: true, name: true } },
        expenseCategory: { select: { id: true, name: true } },
        treasury: { select: { id: true, name: true, code: true } },
        treasuryTransaction: {
          select: {
            id: true,
            partyType: true,
            investorId: true,
            isDeleted: true,
            status: true,
            treasury: { select: { id: true, name: true, code: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(expenses);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("finance", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }

    const body = await request.json();
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    const categoryId = typeof body.categoryId === "string" ? body.categoryId : null;
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const amount = Number(body.amount);

    if (!companyId || !category || !description || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    if (categoryId) {
      const cat = await prisma.expenseCategory.findUnique({ where: { id: categoryId }, select: { id: true, companyId: true } });
      if (!cat) {
        return NextResponse.json({ error: "الفئة غير موجودة", code: "CATEGORY_NOT_FOUND" }, { status: 400 });
      }
      if (cat.companyId !== companyId) {
        return NextResponse.json({ error: "الفئة لا تخص الشركة المختارة", code: "CATEGORY_COMPANY_MISMATCH" }, { status: 400 });
      }
    }

    const expense = await prisma.$transaction(async (tx) => {
      let resolvedTreasuryId: string | null =
        typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null;

      resolvedTreasuryId = await validateTreasuryForCompany(tx, resolvedTreasuryId, companyId);

      if (!resolvedTreasuryId) {
        const def = await ensureDefaultTreasury(tx, companyId);
        resolvedTreasuryId = def.id;
      }

      const created = await tx.expense.create({
        data: {
          companyId,
          treasuryId: resolvedTreasuryId,
          categoryId: categoryId || null,
          category,
          description,
          amount,
          paidBy: actor.id,
        },
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });

      if (resolvedTreasuryId) {
        await postTreasuryTransaction(tx, {
          companyId,
          treasuryId: resolvedTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount,
          description: `مصروف (${category}): ${description}`,
          partyType: "EXPENSE",
          expenseCategoryId: categoryId || null,
          expenseId: created.id,
          createdBy: actor.id,
          skipSideEffects: true,
          // Default was "allow", which is how an expense could take a treasury
          // below zero with no question. Now the guard applies unless the user
          // accepted the overdraft with a reason.
          allowNegativeOverride: false,
          ...readOverdraftConfirmation(body),
        });
      }

      return created;
    });
    return NextResponse.json(expense, { status: 201 });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[expenses:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
