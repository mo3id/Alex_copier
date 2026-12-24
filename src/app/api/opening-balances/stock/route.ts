import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Post the value of opening stock that arrived after the opening entry.
 *
 * A company posts its opening balances and then brings goods in from the stock
 * screen (or the product import), which writes an OPENING_IN movement. Those
 * units sit on the shelf with no value in the ledger, and the opening-balances
 * screen now says so — a warning with no way out is worse than no warning, so
 * this posts the missing part.
 *
 * One entry per product, each carrying the product as its `referenceId`: that
 * is what makes a second click harmless. The entry already exists, so the
 * product is skipped and the amount left to post is zero. Nothing is ever
 * posted twice, and no value is invented: the figure is the product's purchase
 * price times the units its OPENING_IN movements brought in.
 */

export const OPENING_STOCK_REF = "OPENING_BALANCE_STOCK";

interface Candidate {
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  value: number;
}

/** Products whose only stock movements are opening-ins, with their value. */
async function candidatesFor(companyId: string, alreadyPosted: Set<string>): Promise<Candidate[]> {
  const rows = await prisma.stockMovement.findMany({
    where: { warehouse: { companyId } },
    select: { productId: true, quantity: true, movementType: true },
  });
  const realMoved = new Set(rows.filter((row) => row.movementType !== "OPENING_IN").map((row) => row.productId));
  const openingQty = new Map<string, number>();
  for (const row of rows) {
    if (row.movementType !== "OPENING_IN" || realMoved.has(row.productId)) continue;
    openingQty.set(row.productId, (openingQty.get(row.productId) ?? 0) + Number(row.quantity ?? 0));
  }
  const ids = [...openingQty.keys()].filter((id) => !alreadyPosted.has(id));
  if (ids.length === 0) return [];

  const products = await prisma.product.findMany({
    where: { id: { in: ids }, companyId },
    select: { id: true, name: true, purchasePrice: true },
  });
  return products
    .map((product) => {
      const quantity = openingQty.get(product.id) ?? 0;
      const unitCost = Number(product.purchasePrice ?? 0);
      return {
        productId: product.id,
        productName: product.name,
        quantity,
        unitCost,
        value: Math.round(unitCost * quantity * 100) / 100,
      };
    })
    .filter((candidate) => candidate.value > 0);
}

async function postedProductIds(companyId: string): Promise<Set<string>> {
  const entries = await prisma.journalEntry.findMany({
    where: { companyId, referenceType: OPENING_STOCK_REF },
    select: { referenceId: true },
  });
  return new Set(entries.map((entry) => entry.referenceId ?? "").filter(Boolean));
}

async function GET__raw(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const companyId = (new URL(request.url).searchParams.get("companyId") ?? "").trim();
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    const candidates = await candidatesFor(companyId, await postedProductIds(companyId));
    return NextResponse.json({
      count: candidates.length,
      value: Math.round(candidates.reduce((sum, row) => sum + row.value, 0) * 100) / 100,
      items: candidates,
    });
  } catch (error) {
    console.error("GET /api/opening-balances/stock failed", error);
    return NextResponse.json({ error: "تعذر تحميل قيمة المخزون غير المرحّل. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId.trim() : "";
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }

    const result = await auditTransaction(async (tx) => {
      const inventory = await resolveAccountId(tx, companyId, "INVENTORY");
      const equity = await tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } });
      if (!equity) {
        throw new AccountingError(
          "حساب «3900 أرصدة افتتاحية» مش موجود في دليل الحسابات، فمفيش حساب يتقفل عليه القيد.",
          "OPENING_EQUITY_ACCOUNT_MISSING",
          400,
        );
      }
      const only = Array.isArray(body?.productIds)
        ? new Set(body.productIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0))
        : null;
      const candidates = (await candidatesFor(companyId, await postedProductIds(companyId))).filter(
        (candidate) => !only || only.has(candidate.productId),
      );
      const posted: Candidate[] = [];
      for (const candidate of candidates) {
        await postJournalEntry(tx, {
          companyId,
          date: new Date(),
          description: `قيمة مخزون افتتاحي غير مرحّل — ${candidate.productName}`,
          referenceType: OPENING_STOCK_REF,
          referenceId: candidate.productId,
          lines: [
            { accountId: inventory, debit: candidate.value, credit: 0 },
            { accountId: equity.id, debit: 0, credit: candidate.value },
          ],
        });
        posted.push(candidate);
      }
      return posted;
    });

    const total = Math.round(result.reduce((sum, row) => sum + row.value, 0) * 100) / 100;
    if (result.length === 0) {
      // Pressing the button twice is not an error: there is simply nothing left
      // to post, and saying so is the honest answer.
      return NextResponse.json({ posted: 0, value: 0, items: [], message: "مفيش مخزون افتتاحي غير مرحّل — كل القيمة اللي على الرف موجودة في الدفاتر." });
    }
    return NextResponse.json({
      posted: result.length,
      value: total,
      items: result.map((row) => ({ productId: row.productId, productName: row.productName, value: row.value })),
      message: `اترحّل ${result.length} صنف بقيمة ${total} ج.م. كرصيد افتتاحي (مدين مخزون / دائن 3900).`,
    });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("POST /api/opening-balances/stock failed", error);
    return NextResponse.json({ error: "تعذر ترحيل قيمة المخزون. لم يتم حفظ أي بيانات.", code: "POST_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
