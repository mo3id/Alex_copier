import { withApiErrors, authFailure } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { TreasuryError, ensureDefaultTreasury, postTreasuryTransaction, validateTreasuryForCompany } from "@/lib/treasury";

const MAX_BATCH_ITEMS = 50;

interface BatchItem {
  categoryId: string | null;
  category: string;
  description: string;
  amount: number;
}

function parseItem(value: unknown): BatchItem | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const categoryId =
    typeof raw.categoryId === "string" && raw.categoryId.trim()
      ? raw.categoryId.trim()
      : null;
  const category = typeof raw.category === "string" ? raw.category.trim() : "";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const amount = Number(raw.amount);

  if (!categoryId && !category) return null;
  if (!description || !Number.isFinite(amount) || amount <= 0) return null;
  return { categoryId, category, description, amount };
}

function badRequest(error: string, code?: string) {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status: 400 });
}

async function POST__raw(request: Request) {
  /** Set once the request names a client id, so a race answers like a repeat. */
  let idempotentKey: { companyId: string; clientRequestId: string } | null = null;
  const batchInclude = {
    company: true,
    payer: { select: { id: true, name: true } },
    expenseCategory: { select: { id: true, name: true } },
    treasury: { select: { id: true, name: true, code: true } },
  } as const;
  try {
    const actor = await requireAction("finance", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return badRequest("بيانات المصروف غير صحيحة");
    const payload = body as Record<string, unknown>;
    const companyId = typeof payload.companyId === "string" ? payload.companyId.trim() : "";
    const rawItems = payload.items;

    if (
      !companyId ||
      !Array.isArray(rawItems) ||
      rawItems.length === 0 ||
      rawItems.length > MAX_BATCH_ITEMS
    ) {
      return badRequest("بيانات المصروف غير صحيحة");
    }

    const items: BatchItem[] = [];
    for (const rawItem of rawItems) {
      const item = parseItem(rawItem);
      if (!item) return badRequest("بيانات المصروف غير صحيحة");
      items.push(item);
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return badRequest("الشركة غير موجودة", "COMPANY_NOT_FOUND");

    // One id per save attempt: the first row carries it, so a repeated submit finds the
    // expenses it already made instead of paying the same money out again.
    const clientRequestId =
      typeof payload.clientRequestId === "string" && payload.clientRequestId.trim()
        ? payload.clientRequestId.trim().slice(0, 120)
        : "";
    if (clientRequestId) {
      idempotentKey = { companyId, clientRequestId };
      const already = await prisma.expense.findMany({ where: idempotentKey, include: batchInclude });
      if (already.length > 0) {
        return NextResponse.json(
          {
            created: already,
            count: already.length,
            total: already.reduce((sum, expense) => sum + expense.amount, 0),
            duplicateRequest: true,
          },
          { status: 200 },
        );
      }
    }

    const categoryIds = [
      ...new Set(items.map((item) => item.categoryId).filter((id): id is string => Boolean(id))),
    ];
    const categories = categoryIds.length
      ? await prisma.expenseCategory.findMany({
          where: { id: { in: categoryIds } },
          select: { id: true, name: true, companyId: true },
        })
      : [];
    const categoryById = new Map(categories.map((category) => [category.id, category]));

    for (const item of items) {
      if (!item.categoryId) continue;
      const category = categoryById.get(item.categoryId);
      if (!category) return badRequest("الفئة غير موجودة", "CATEGORY_NOT_FOUND");
      if (category.companyId !== companyId) {
        return badRequest("الفئة لا تخص الشركة المختارة", "CATEGORY_COMPANY_MISMATCH");
      }
      if (!item.category) item.category = category.name;
    }

    const requestedTreasuryId =
      typeof payload.treasuryId === "string" && payload.treasuryId.trim() ? payload.treasuryId.trim() : null;
    const investorId =
      typeof payload.investorId === "string" && payload.investorId.trim() ? payload.investorId.trim() : null;
    if (investorId) {
      const investor = await prisma.investor.findUnique({
        where: { id: investorId },
        select: { companyId: true, isActive: true },
      });
      if (!investor) return badRequest("المستثمر غير موجود", "INVESTOR_NOT_FOUND");
      if (investor.companyId !== companyId) return badRequest("المستثمر لا يتبع الشركة المختارة", "INVESTOR_COMPANY_MISMATCH");
      if (!investor.isActive) return badRequest("المستثمر غير نشط", "INVESTOR_INACTIVE");
    }

    // Every expense is paid out of a treasury: the chosen one, else the company default.
    const created = await auditTransaction(async (tx) => {
      let treasuryId = await validateTreasuryForCompany(tx, requestedTreasuryId, companyId);
      if (!treasuryId) treasuryId = (await ensureDefaultTreasury(tx, companyId)).id;
      const rows = [];
      for (const [lineIndex, item] of items.entries()) {
        const expense = await tx.expense.create({
          data: {
            companyId,
            clientRequestId: lineIndex === 0 && idempotentKey ? idempotentKey.clientRequestId : null,
            treasuryId,
            categoryId: item.categoryId,
            category: item.category,
            description: item.description,
            amount: item.amount,
            paidBy: actor.id,
          },
          include: {
            company: true,
            payer: { select: { id: true, name: true } },
            expenseCategory: { select: { id: true, name: true } },
            treasury: { select: { id: true, name: true, code: true } },
          },
        });
        await postTreasuryTransaction(tx, {
          companyId,
          treasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: item.amount,
          description: `مصروف (${item.category}): ${item.description}`,
          partyType: investorId ? "INVESTOR" : "EXPENSE",
          investorId,
          expenseCategoryId: item.categoryId,
          expenseId: expense.id,
          createdBy: actor.id,
          skipSideEffects: true,
          ...readOverdraftConfirmation(body),
        });
        rows.push(expense);
      }
      return rows;
    }, { timeout: 60000 });

    return NextResponse.json(
      {
        created,
        count: created.length,
        total: created.reduce((sum, expense) => sum + expense.amount, 0),
      },
      { status: 201 }
    );
  } catch (error) {
    // Two identical submits can both pass the check and race; the unique index lets one
    // through and the loser answers with the expenses the winner made.
    if (idempotentKey && (error as { code?: string })?.code === "P2002") {
      const already = await prisma.expense.findMany({ where: idempotentKey, include: batchInclude });
      if (already.length > 0) {
        return NextResponse.json(
          {
            created: already,
            count: already.length,
            total: already.reduce((sum, expense) => sum + expense.amount, 0),
            duplicateRequest: true,
          },
          { status: 200 },
        );
      }
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json(
      { error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" },
      { status: traceError("[expenses:batch] create failed", error) }
    );
  }
}

export const POST = withApiErrors(POST__raw);
