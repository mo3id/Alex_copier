import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { OPENING_REF, OPENING_REVERSAL_REF } from "../route";

/**
 * Correct one line of a posted opening balance.
 *
 * Before this, the only way to fix a figure typed on the opening-balances
 * screen was to reverse the whole entry and post everything again: one wrong
 * customer meant reversing the customers, the suppliers, the tills and the
 * shelves together, and re-typing numbers nobody had questioned. The
 * accountant asked for a path that fixes the one line.
 *
 * So a correction posts a second, small entry for the difference only. The
 * original entry is never edited or deleted — it stays in the journal as
 * history, and the correction points back at it — and the line it touches is
 * moved by the same difference, so the card, the ledger, the trial balance and
 * the treasury all keep reading the same number.
 *
 * Stock is deliberately not corrected here: a quantity is not a figure, it
 * moves with a stock movement, and changing it from this screen would leave
 * the shelf and the movement history disagreeing. The refusal names the screen
 * that does it properly.
 */

export const OPENING_ADJUST_REF = "OPENING_BALANCE_ADJUST";

const KINDS = new Set(["CUSTOMER", "SUPPLIER", "TREASURY", "STOCK"]);

const round2 = (value: number) => Math.round(value * 100) / 100;

type Line = { accountId: string; debit: number; credit: number };

/**
 * Two lines for the difference: the line's own account on the side its sign
 * asks for, and «أرصدة افتتاحية» on the other side. A correction that grew a
 * debt debits the receivable; one that shrank it credits the receivable.
 */
function correctionLines(
  accountId: string,
  equityId: string,
  delta: number,
  naturalDebit: boolean,
): Line[] {
  const amount = Math.abs(round2(delta));
  if (amount < 0.005) return [];
  const debit = naturalDebit ? delta > 0 : delta < 0;
  return debit
    ? [
        { accountId, debit: amount, credit: 0 },
        { accountId: equityId, debit: 0, credit: amount },
      ]
    : [
        { accountId: equityId, debit: amount, credit: 0 },
        { accountId, debit: 0, credit: amount },
      ];
}

export async function POST(request: Request) {
  /**
   * Set once the request names an attempt id, so a race that slips past the
   * pre-check can still answer with the entry the winner made.
   */
  let idempotent: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) return authFailure(await requireAuth());

    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId : "";
    const kind = String(body?.kind ?? "").toUpperCase();
    const refId = typeof body?.refId === "string" ? body.refId : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    const newAmount = Number(body?.newAmount);
    const clientRequestId =
      typeof body?.clientRequestId === "string" && body.clientRequestId.trim()
        ? body.clientRequestId.trim()
        : null;
    // What the screen showed the accountant when he opened the dialog. The
    // difference is always computed from the balance as it stands at save time,
    // never from this figure; but if the balance moved since his screen was
    // drawn, he is told so instead of quietly correcting by a number he never
    // saw.
    const expectedCurrent =
      body?.expectedCurrent === undefined || body?.expectedCurrent === null
        ? null
        : Number(body?.expectedCurrent);
    if (clientRequestId && companyId) idempotent = { companyId, clientRequestId };

    if (!companyId) {
      return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (!KINDS.has(kind) || !refId) {
      return NextResponse.json(
        { error: "السطر المطلوب تصحيحه غير محدد. اختر السطر من الشاشة تاني.", code: "INVALID_LINE" },
        { status: 400 },
      );
    }
    if (!Number.isFinite(newAmount)) {
      return NextResponse.json({ error: "الرصيد الصحيح لازم يكون رقم.", code: "INVALID_AMOUNT" }, { status: 400 });
    }
    if (reason.length < 3) {
      return NextResponse.json(
        { error: "اكتب سبب التصحيح — التصحيح بيسجّل قيد في اليومية، ولازم يبقى واضح ليه.", code: "REASON_REQUIRED" },
        { status: 400 },
      );
    }
    if (kind === "STOCK") {
      return NextResponse.json(
        {
          error:
            "تصحيح المخزون الافتتاحي بيتعمل من شاشة تسوية المخزون، لأن الكمية بتتحرك بحركة مخزون مش برقم في قيد — ولو غيّرناها من هنا، الرصيد على الرف وحكاية الحركة يختلفوا.",
          code: "STOCK_CORRECTION_ELSEWHERE",
        },
        { status: 409 },
      );
    }

    const date = body?.date ? new Date(String(body.date)) : new Date();
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "تاريخ التصحيح غير صالح.", code: "INVALID_DATE" }, { status: 400 });
    }

    const result = await auditTransaction(async (tx) => {
      // A repeated submit (a double click, a retried request) must not post a
      // second entry: the same attempt id gets the entry the first one made.
      if (clientRequestId) {
        const already = await tx.openingBalanceLine.findFirst({
          where: { companyId, clientRequestId },
          select: { entryId: true },
        });
        if (already) {
          const entry = await tx.journalEntry.findUnique({
            where: { id: already.entryId },
            select: { entryNumber: true },
          });
          return {
            duplicateRequest: true,
            entryId: already.entryId,
            entryNumber: entry?.entryNumber ?? "",
            name: "",
            original: 0,
            adjusted: 0,
            current: newAmount,
            delta: 0,
          };
        }
      }

      // The correction corrects a posting that exists. Without a live opening
      // entry there is nothing to correct, and a fresh posting is the right
      // path, so say that instead of writing a stray entry.
      const [postedEntries, reversedEntries] = await Promise.all([
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REF },
          select: { id: true, entryNumber: true },
        }),
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REVERSAL_REF },
          select: { referenceId: true },
        }),
      ]);
      const reversedIds = new Set(reversedEntries.map((entry) => entry.referenceId ?? ""));
      const live = postedEntries.filter((entry) => !reversedIds.has(entry.id));
      if (live.length === 0) {
        throw new AccountingError(
          "الشركة دي ملهاش أرصدة افتتاحية مسجّلة، فمفيش سطر يتصحح. سجّل الأرصدة الافتتاحية من الشاشة الأول.",
          "NO_OPENING_ENTRY",
          409,
        );
      }
      const openingEntryIds = live.map((entry) => entry.id);

      // What this line was posted with, and what earlier corrections did to it.
      const [postedLines, adjustedLines] = await Promise.all([
        tx.openingBalanceLine.findMany({
          where: { companyId, kind, refId, entryId: { in: openingEntryIds } },
          select: { amount: true },
        }),
        tx.openingBalanceLine.findMany({
          where: { companyId, kind, refId, entryId: { notIn: openingEntryIds } },
          select: { amount: true },
        }),
      ]);
      const original = round2(postedLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0));
      const adjusted = round2(adjustedLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0));

      const equity = await tx.account.findFirst({
        where: { companyId, code: "3900" },
        select: { id: true },
      });
      if (!equity) {
        throw new AccountingError(
          "مش هنقدر نسجل التصحيح لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل الشركة. ضيفه وبعدها كرر.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }

      let name = "";
      let current = 0;
      let delta = 0;
      let lines: Line[] = [];

      if (kind === "CUSTOMER") {
        const customer = await tx.customer.findFirst({
          where: { id: refId },
          select: { id: true, name: true, totalDebt: true, remainingDebt: true },
        });
        if (!customer) {
          throw new AccountingError("العميل ده مش موجود.", "CUSTOMER_NOT_FOUND", 404);
        }
        const ledger = await tx.customerLedger.findUnique({
          where: { customerId_companyId: { customerId: refId, companyId } },
          select: { balance: true },
        });
        name = customer.name;
        current = round2(Number(ledger?.balance ?? 0));
        delta = round2(newAmount - current);
        if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
          throw new AccountingError(
            `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
            "STALE_BALANCE",
            409,
          );
        }

        if (Math.abs(delta) < 0.005) {
          throw new AccountingError(
            "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
            "NO_DIFFERENCE",
            409,
          );
        }
        const receivable = await resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE");
        lines = correctionLines(receivable, equity.id, delta, true);

        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: refId, companyId } },
          create: { customerId: refId, companyId, balance: newAmount },
          update: { balance: { increment: delta } },
        });
        // The card carries the same debt the ledger does, so the customers
        // screen cannot disagree with account 1100 after a correction.
        await tx.customer.update({
          where: { id: refId },
          data: {
            totalDebt: { increment: delta },
            remainingDebt: { increment: delta },
          },
        });
      } else if (kind === "SUPPLIER") {
        const supplier = await tx.supplier.findFirst({
          where: { id: refId, companyId },
          select: { id: true, name: true },
        });
        if (!supplier) {
          throw new AccountingError("المورد ده مش موجود في الشركة دي.", "SUPPLIER_NOT_FOUND", 404);
        }
        const ledger = await tx.supplierLedger.findUnique({
          where: { supplierId_companyId: { supplierId: refId, companyId } },
          select: { balance: true },
        });
        // A supplier ledger carries a credit as a negative balance; the screen
        // and the accountant speak in the positive payable.
        name = supplier.name;
        current = round2(-Number(ledger?.balance ?? 0));
        delta = round2(newAmount - current);
        if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
          throw new AccountingError(
            `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
            "STALE_BALANCE",
            409,
          );
        }

        if (Math.abs(delta) < 0.005) {
          throw new AccountingError(
            "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
            "NO_DIFFERENCE",
            409,
          );
        }
        const payable = await resolveAccountId(tx, companyId, "SUPPLIER_PAYABLE");
        lines = correctionLines(payable, equity.id, delta, false);

        await tx.supplierLedger.upsert({
          where: { supplierId_companyId: { supplierId: refId, companyId } },
          create: { supplierId: refId, companyId, balance: -newAmount },
          update: { balance: { increment: -delta } },
        });
      } else {
        const treasury = await tx.treasury.findFirst({
          where: { id: refId, companyId },
          select: { id: true, name: true, currentBalance: true },
        });
        if (!treasury) {
          throw new AccountingError("الخزينة دي مش موجودة في الشركة.", "TREASURY_NOT_FOUND", 404);
        }
        name = treasury.name;
        current = round2(Number(treasury.currentBalance ?? 0));
        delta = round2(newAmount - current);
        if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
          throw new AccountingError(
            `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
            "STALE_BALANCE",
            409,
          );
        }

        if (Math.abs(delta) < 0.005) {
          throw new AccountingError(
            "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
            "NO_DIFFERENCE",
            409,
          );
        }
        const cash = await resolveAccountId(tx, companyId, "CASH");
        lines = correctionLines(cash, equity.id, delta, true);

        // A till that has already paid or received keeps its vouchers; the
        // correction moves the balance they sit on, it does not rewrite them.
        await tx.treasury.update({
          where: { id: refId },
          data: { currentBalance: { increment: delta } },
        });
      }

      if (lines.length === 0) {
        throw new AccountingError("مفيش فرق يتسجل.", "NO_DIFFERENCE", 409);
      }

      const entryId = await postJournalEntry(tx, {
        companyId,
        date,
        description: `تصحيح رصيد افتتاحي — ${name}`,
        referenceType: OPENING_ADJUST_REF,
        referenceId: live[0].id,
        lines,
      });

      // The correction is stored as a line against its own entry, so the screen
      // can show «الأصلي · التصحيحات · الحالي» and a later reversal of the
      // original still knows exactly what was changed afterwards.
      await tx.openingBalanceLine.create({
        data: {
          companyId,
          entryId,
          kind,
          refId,
          amount: delta,
          ...(clientRequestId ? { clientRequestId } : {}),
        },
      });

      const entry = await tx.journalEntry.findUnique({
        where: { id: entryId },
        select: { entryNumber: true },
      });

      return {
        entryId,
        entryNumber: entry?.entryNumber ?? "",
        name,
        original,
        adjusted: round2(adjusted + delta),
        current: newAmount,
        delta,
      };
    }, { timeout: 30_000, maxWait: 15_000 });

    const repeated = Boolean((result as { duplicateRequest?: boolean }).duplicateRequest);
    return NextResponse.json({ ok: true, ...result }, { status: repeated ? 200 : 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    // Two identical submits can both pass the pre-check and race to insert. The
    // unique index on the attempt id makes one of them lose, and the loser
    // answers with the winner's entry instead of failing or posting twice.
    const raced = idempotent as { companyId: string; clientRequestId: string } | null;
    if ((error as { code?: string })?.code === "P2002" && raced) {
      const line = await prisma.openingBalanceLine.findFirst({
        where: { companyId: raced.companyId, clientRequestId: raced.clientRequestId },
        select: { entryId: true },
      });
      if (line) {
        const entry = await prisma.journalEntry.findUnique({
          where: { id: line.entryId },
          select: { entryNumber: true },
        });
        return NextResponse.json(
          { ok: true, duplicateRequest: true, entryId: line.entryId, entryNumber: entry?.entryNumber ?? "" },
          { status: 200 },
        );
      }
    }
    console.error("[opening-balances/adjust] POST failed:", error);
    return NextResponse.json(
      { error: "تعذر تسجيل التصحيح. لم يتسجل شيء.", code: "ADJUST_FAILED" },
      { status: 500 },
    );
  }
}

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
