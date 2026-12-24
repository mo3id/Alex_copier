import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { ensureStandardAccounts, STANDARD_ACCOUNTS } from "@/lib/chart-of-accounts";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";


export const dynamic = "force-dynamic";

async function GET__raw(request: Request) {
  const user = await requirePageAccess("chartOfAccounts");
  if (!user) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "VALIDATION_FAILED" }, { status: 400 });
  }
  // The chart is a company's own books. Asking for another company's chart
  // returned it in full, so the company the request names is checked against
  // the one the user may act in before anything is read.
  if (!canActOnCompany(user as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
  }

  const [accounts, sums] = await Promise.all([
    prisma.account.findMany({
      where: { companyId },
      orderBy: { code: "asc" },
      // The stored `balance` column is not read: it is zero everywhere and the
      // figure below comes from the journal lines. Selecting it only invited a
      // screen to trust a number that never moves.
      select: { id: true, code: true, name: true, accountType: true, isActive: true },
    }),
    prisma.journalEntryItem.groupBy({
      by: ["accountId"],
      where: { journalEntry: { companyId } },
      _sum: { debit: true, credit: true },
    }),
  ]);

  // The balance shown is the one the journal lines give, not the stored opening
  // figure: an account the ledger has moved must never read as untouched.
  const byAccount = new Map(
    sums.map((row) => [
      row.accountId,
      Math.round(((row._sum.debit ?? 0) - (row._sum.credit ?? 0)) * 100) / 100,
    ]),
  );

  return NextResponse.json({
    accounts: accounts.map((account) => ({
      ...account,
      // `Account.balance` is a dead column: nothing writes it except the company
      // reset and nothing reads it. It is reported as a deprecated field with a
      // null value so a screen cannot build on a number that is always zero —
      // remove it from the response once no caller asks for it.
      /** @deprecated always null — read `balance`, which the journal lines give. */
      openingBalance: null,
      balance: byAccount.get(account.id) ?? 0,
    })),
    standard: STANDARD_ACCOUNTS,
  });
}

async function POST__raw(request: Request) {
  // Creating the standard set is the one action a new company needs; adding a
  // single account is the same permission.
  const actor = await requireAction("chartOfAccounts", "add");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const companyId = typeof body?.companyId === "string" ? body.companyId : "";
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "VALIDATION_FAILED" }, { status: 400 });
  }
  // Same check on the way in: a company-scoped user may only add accounts to
  // their own company, whatever companyId the body carries.
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
  }

  if (body?.action === "seed") {
    const result = await ensureStandardAccounts(companyId);
    return NextResponse.json({
      ...result,
      message:
        result.created.length === 0
          ? "كل الحسابات القياسية موجودة بالفعل — لم يتغير شيء."
          : `اتعمل ${result.created.length} حساب قياسي${result.linkedHrFields.length ? " واتربطت بإعدادات الرواتب" : ""}.`,
    });
  }

  const code = String(body?.code ?? "").trim();
  const name = String(body?.name ?? "").trim();
  const accountType = String(body?.accountType ?? "");
  if (!code || !name) {
    return NextResponse.json({ error: "كود الحساب واسمه مطلوبان.", code: "VALIDATION_FAILED" }, { status: 400 });
  }
  if (!["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"].includes(accountType)) {
    return NextResponse.json({ error: "نوع الحساب غير صحيح.", code: "VALIDATION_FAILED" }, { status: 400 });
  }

  const clash = await prisma.account.findFirst({ where: { companyId, code }, select: { id: true } });
  if (clash) {
    return NextResponse.json({ error: `الكود ${code} مستخدم بالفعل في هذه الشركة.`, code: "CODE_TAKEN" }, { status: 409 });
  }

  const account = await prisma.account.create({
    data: { companyId, code, name, accountType: accountType as "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE" },
    select: { id: true, code: true, name: true, accountType: true, isActive: true },
  });
  return NextResponse.json({ account });
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
