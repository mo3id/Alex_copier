import { withApiErrors, authFailure } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { egyptDayEnd, egyptDayStart } from "@/lib/datetime";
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
      return authFailure(authed);
    }
    const { searchParams } = new URL(request.url);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));
    // The period belongs to the query, not to the loaded page: a report that
    // filtered in the browser only ever covered the rows that had been fetched.
    const from = (searchParams.get("from") ?? "").trim();
    const to = (searchParams.get("to") ?? "").trim();
    const dateFilter = from || to
      ? {
          date: {
            ...(from ? { gte: egyptDayStart(from) } : {}),
            ...(to ? { lte: egyptDayEnd(to) } : {}),
          },
        }
      : {};
    const expenses = await prisma.expense.findMany({
      where: { ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}), ...dateFilter },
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
  /** Set once the request names a client id, so a race answers like a repeat. */
  let idempotentKey: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("finance", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    const companyDenied = crossCompanyResponse(actor as CompanyScopedActor, companyId);
    if (companyDenied) return companyDenied;
    // A repeated save must not pay the money out twice: the same form sends the same
    // id, and the second attempt gets the expense the first one already made.
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim() ? body.clientRequestId.trim().slice(0, 120) : "";
    const categoryId = typeof body.categoryId === "string" ? body.categoryId : null;
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const amount = Number(body.amount);

    // One message that says "check the fields" without naming any leaves the
    // person guessing. Each missing field gets its own sentence.
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة.", code: "VALIDATION_FAILED", field: "companyId" }, { status: 400 });
    }
    if (!category) {
      return NextResponse.json({ error: "نوع المصروف مطلوب — اكتب الفئة (مثلاً: تشغيل، إيجار، صيانة).", code: "VALIDATION_FAILED", field: "category" }, { status: 400 });
    }
    if (!description) {
      return NextResponse.json({ error: "وصف المصروف مطلوب.", code: "VALIDATION_FAILED", field: "description" }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "المبلغ لازم يكون رقم أكبر من صفر.", code: "VALIDATION_FAILED", field: "amount" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    if (clientRequestId) {
      idempotentKey = { companyId, clientRequestId };
      const already = await prisma.expense.findFirst({
        where: idempotentKey,
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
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

    const expense = await auditTransaction(async (tx) => {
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
          clientRequestId: idempotentKey ? idempotentKey.clientRequestId : null,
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
          // A treasury may go below zero only when the person accepted it and
          // wrote why. The expenses screen already asks for both and retries
          // with them; refusing here made that dialog pointless, because no
          // expense could ever be recorded from a treasury that was short.
          allowNegativeOverride: readOverdraftConfirmation(body).confirmInsufficientBalance,
          ...readOverdraftConfirmation(body),
        });
      }

      return created;
    });
    return NextResponse.json(expense, { status: 201 });
  } catch (error) {
    // Two identical submits can both pass the check above and race to insert. The
    // unique index lets one through; the loser answers with the expense that won.
    if (idempotentKey && (error as { code?: string })?.code === "P2002") {
      const already = await prisma.expense.findFirst({
        where: idempotentKey,
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[expenses:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
