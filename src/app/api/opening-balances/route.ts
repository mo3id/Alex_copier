import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Opening balances, in one action.
 *
 * A company that starts mid-life has debts, stock and cash already. This posts
 * them as one dated entry: customers' balances and stock and cash on the debit
 * side, suppliers' balances on the credit side, and whatever is left over goes
 * to «أرصدة افتتاحية» (3900) so the entry balances and the balance sheet tells
 * the truth from day one.
 *
 * GET reports what the cards and the shelves say today, so the screen can show
 * the accountant the numbers before he confirms. POST writes it. Nothing here
 * is automatic: it never runs on its own, and a company that has already been
 * posted is refused rather than doubled.
 */
export const OPENING_REF = "OPENING_BALANCE";

export async function GET(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId") ?? "";
  if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
  }

  const [customers, suppliers, stock, treasuries, posted] = await Promise.all([
    prisma.customerLedger.findMany({ where: { companyId }, select: { balance: true } }),
    prisma.supplier.findMany({ where: { companyId }, select: { id: true, name: true } }),
    prisma.warehouseInventory.findMany({
      where: { warehouse: { companyId } },
      select: { quantity: true, product: { select: { purchasePrice: true } } },
    }),
    prisma.treasury.findMany({ where: { companyId }, select: { id: true, name: true, currentBalance: true } }),
    prisma.journalEntry.count({ where: { companyId, referenceType: OPENING_REF } }),
  ]);

  const stockValue = stock.reduce(
    (sum, row) => sum + Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0),
    0,
  );

  return NextResponse.json({
    companyId,
    alreadyPosted: posted > 0,
    suggested: {
      customersTotal: Math.round(customers.reduce((s, c) => s + Number(c.balance ?? 0), 0) * 100) / 100,
      suppliersCount: suppliers.length,
      stockValue: Math.round(stockValue * 100) / 100,
      treasuries: treasuries.map((t) => ({ id: t.id, name: t.name, balance: t.currentBalance })),
    },
  });
}

export async function POST(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) return authFailure(await requireAuth());
    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId : "";
    if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (body?.dryRun === true) return NextResponse.json({ dryRun: true, plan: body });

    const date = body?.date ? new Date(String(body.date)) : new Date();
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "تاريخ الأرصدة الافتتاحية غير صالح.", code: "INVALID_DATE" }, { status: 400 });
    }

    const customersTotal = Math.round(Number(body?.customersTotal ?? 0) * 100) / 100;
    const suppliersTotal = Math.round(Number(body?.suppliersTotal ?? 0) * 100) / 100;
    const stockValue = Math.round(Number(body?.stockValue ?? 0) * 100) / 100;
    const cashTotal = Math.round(Number(body?.cashTotal ?? 0) * 100) / 100;

    if (![customersTotal, suppliersTotal, stockValue, cashTotal].some((v) => Math.abs(v) > 0.005)) {
      return NextResponse.json({ error: "مفيش أرصدة افتتاحية تتسجل — كل الأرقام صفر.", code: "EMPTY_OPENING" }, { status: 400 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.journalEntry.count({ where: { companyId, referenceType: OPENING_REF } });
      if (existing > 0) {
        throw new AccountingError(
          "الشركة دي اتسجلت لها أرصدة افتتاحية قبل كده. لو محتاج تعديل، اعكس القيد القديم أولاً.",
          "OPENING_ALREADY_POSTED",
          409,
        );
      }

      const [receivable, inventory, cash, payable, equity] = await Promise.all([
        resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE"),
        resolveAccountId(tx, companyId, "INVENTORY"),
        resolveAccountId(tx, companyId, "CASH"),
        resolveAccountId(tx, companyId, "SUPPLIER_PAYABLE"),
        tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } }),
      ]);
      if (!equity) {
        throw new AccountingError(
          "مش هنقدر نسجل الأرصدة الافتتاحية لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل الشركة. ضيفه وبعدها كرر.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }

      // Each figure goes on the side its sign asks for. A treasury can be
      // overdrawn on the day the books open, and dropping that from the entry
      // would post something different from the screen the accountant approved.
      const side = (accountId: string, value: number, naturalDebit: boolean) => {
        if (Math.abs(value) < 0.005) return [];
        const debit = naturalDebit ? value > 0 : value < 0;
        return [{ accountId, debit: debit ? Math.abs(value) : 0, credit: debit ? 0 : Math.abs(value) }];
      };
      const lines = [
        ...side(receivable, customersTotal, true),
        ...side(inventory, stockValue, true),
        ...side(cash, cashTotal, true),
        ...side(payable, suppliersTotal, false),
      ];
      const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
      const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
      const difference = Math.round((debit - credit) * 100) / 100;
      // Whatever is left over is the opening equity — that is what makes the
      // entry balance and the balance sheet honest.
      lines.push(
        difference >= 0
          ? { accountId: equity.id, debit: 0, credit: Math.abs(difference) }
          : { accountId: equity.id, debit: Math.abs(difference), credit: 0 },
      );

      const entryId = await postJournalEntry(tx, {
        companyId,
        date,
        description: "أرصدة افتتاحية",
        referenceType: OPENING_REF,
        referenceId: companyId,
        lines,
      });

      // The stock the books open with is also recorded as movements, one per
      // product and warehouse, so a product's card and its movement history start
      // from the same quantity. The inventory rows are the source: this writes
      // the movement that was missing, it does not touch the quantity.
      const stockRows = await tx.warehouseInventory.findMany({
        where: { warehouse: { companyId } },
        select: { warehouseId: true, productId: true, quantity: true },
      });
      const openingMovements = stockRows.filter((row) => Number(row.quantity) > 0);
      if (openingMovements.length) {
        await tx.stockMovement.createMany({
          data: openingMovements.map((row) => ({
            warehouseId: row.warehouseId,
            productId: row.productId,
            quantity: Number(row.quantity),
            movementType: "OPENING_IN" as const,
            referenceId: companyId,
            notes: "رصيد افتتاحي",
          })),
        });
      }

      return { entryId, difference, openingMovements: openingMovements.length };
    }, { timeout: 30_000, maxWait: 15_000 });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("[opening-balances] POST failed:", error);
    return NextResponse.json({ error: "تعذر تسجيل الأرصدة الافتتاحية. لم يتسجل شيء.", code: "OPENING_FAILED" }, { status: 500 });
  }
}
