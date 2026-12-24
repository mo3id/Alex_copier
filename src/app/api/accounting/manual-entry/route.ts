import { withApiErrors } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { NextResponse } from "next/server";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { postJournalEntry } from "@/lib/accounting/journal";
import { egyptDayStart, isAfterEgyptToday } from "@/lib/datetime";

/**
 * A manual adjustment entry.
 *
 * Some things have no document behind them: a test-data cleanup, a reclass, a
 * correction an auditor asked for. The accountant still has to be able to book
 * them — balanced, with a reason, and in the audit log — and the entry is then
 * as permanent as any other: a mistake is corrected by a second manual entry,
 * never by editing or deleting this one.
 *
 * Roles: accountant and general manager only.
 */
const ROLES = ["ACCOUNTANT", "GENERAL_MANAGER"] as const;
const REF = "MANUAL";

type Line = { accountId?: unknown; debit?: unknown; credit?: unknown };

function money(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireRole(...ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "قيد التسوية اليدوي للمحاسب أو المدير العام فقط", code: "MANUAL_ENTRY_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      companyId?: unknown;
      date?: unknown;
      reason?: unknown;
      lines?: unknown;
    };

    const companyId = String(body.companyId ?? "").trim();
    const reason = String(body.reason ?? "").trim();
    const dateRaw = String(body.date ?? "").trim();
    const lines = Array.isArray(body.lines) ? (body.lines as Line[]) : [];

    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    // A journal entry is a write into a company's books; the id comes from the
    // body, so it is checked against the actor before anything is posted.
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "هذا القيد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    if (reason.length < 5) {
      return NextResponse.json(
        { error: "سبب القيد إلزامي — اكتب سببًا واضحًا (٥ حروف على الأقل)", code: "REASON_REQUIRED" },
        { status: 400 },
      );
    }
    // A date-only entry is a calendar day in Cairo, not an instant on the
    // server's clock: parsed the old way, an entry made at 00:30 landed on
    // yesterday's date.
    const date = dateRaw ? egyptDayStart(String(dateRaw)) : new Date();
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "تاريخ القيد غير صحيح", code: "INVALID_DATE" }, { status: 400 });
    }
    if (dateRaw && isAfterEgyptToday(String(dateRaw))) {
      return NextResponse.json({ error: "لا يمكن تسجيل قيد بتاريخ في المستقبل", code: "FUTURE_DATE" }, { status: 400 });
    }
    if (lines.length < 2) {
      return NextResponse.json(
        { error: "القيد محتاج طرفين على الأقل (مدين ودائن)", code: "TOO_FEW_LINES" },
        { status: 400 },
      );
    }

    const clean = lines
      .map((line) => ({
        accountId: String(line.accountId ?? "").trim(),
        debit: money(line.debit),
        credit: money(line.credit),
      }))
      .filter((line) => line.debit > 0 || line.credit > 0);

    for (const line of clean) {
      if (!line.accountId) {
        return NextResponse.json({ error: "كل سطر محتاج حساب", code: "ACCOUNT_REQUIRED" }, { status: 400 });
      }
      if (line.debit < 0 || line.credit < 0) {
        return NextResponse.json({ error: "المبالغ لا تكون سالبة", code: "NEGATIVE_AMOUNT" }, { status: 400 });
      }
      if (line.debit > 0 && line.credit > 0) {
        return NextResponse.json(
          { error: "السطر الواحد إما مدين أو دائن — مش الاتنين", code: "BOTH_SIDES" },
          { status: 400 },
        );
      }
    }
    const totalDebit = Math.round(clean.reduce((s, l) => s + l.debit, 0) * 100) / 100;
    const totalCredit = Math.round(clean.reduce((s, l) => s + l.credit, 0) * 100) / 100;
    if (totalDebit <= 0 || totalCredit <= 0) {
      return NextResponse.json({ error: "القيد فاضي — لازم مبالغ", code: "EMPTY_ENTRY" }, { status: 400 });
    }
    if (Math.abs(totalDebit - totalCredit) > 0.005) {
      return NextResponse.json(
        {
          error: `القيد غير متوازن — مدين ${formatNumberAr(totalDebit)} مقابل دائن ${formatNumberAr(totalCredit)}`,
          code: "UNBALANCED",
          totalDebit,
          totalCredit,
        },
        { status: 400 },
      );
    }

    return await auditTransaction(async (db) => {
      const company = await db.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
      }
      const ids = Array.from(new Set(clean.map((l) => l.accountId)));
      const accounts = await db.account.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, code: true, name: true },
      });
      if (accounts.length !== ids.length) {
        return NextResponse.json(
          { error: "فيه حساب مش تابع للشركة المختارة", code: "ACCOUNT_COMPANY_MISMATCH" },
          { status: 400 },
        );
      }

      const entryId = await postJournalEntry(db as never, {
        companyId,
        date,
        description: `قيد تسوية يدوي — ${reason}`,
        referenceType: REF,
        lines: clean.map((line) => ({
          accountId: line.accountId,
          debit: line.debit,
          credit: line.credit,
        })),
      });

      const entry = await db.journalEntry.findUnique({
        where: { id: entryId },
        select: { id: true, entryNumber: true, date: true, description: true },
      });

      await db.approvalLog.create({
        data: {
          userId: actor.id,
          action: "MANUAL_JOURNAL_ENTRY",
          entityType: "JournalEntry",
          entityId: entryId,
          notes: `قيد تسوية يدوي بمبلغ ${formatNumberAr(totalDebit)} — ${reason}`,
        },
      });

      return NextResponse.json(
        { entry, totalDebit, totalCredit, lines: clean.length, company: company.name },
        { status: 201 },
      );
    });
  } catch {
    return NextResponse.json({ error: "تعذر حفظ القيد. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
