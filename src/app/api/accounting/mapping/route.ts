import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";


export const dynamic = "force-dynamic";

/**
 * Which ledger account each cash box and each expense category posts to.
 * Without this mapping a voucher cannot be booked, and the cash account in the
 * books cannot equal the sum of the boxes.
 */
async function GET__raw(request: Request) {
  const user = await requirePageAccess("settings");
  if (!user) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "VALIDATION_FAILED" }, { status: 400 });
  }
  // The mapping names the company's own accounts and boxes, so another
  // company's chart must not be readable through this screen.
  if (!canActOnCompany(user as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
  }

  const [accounts, treasuries, categories] = await Promise.all([
    prisma.account.findMany({
      where: { companyId, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, accountType: true },
    }),
    prisma.treasury.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, type: true, isActive: true, accountId: true },
    }),
    prisma.expenseCategory.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, accountId: true },
    }),
  ]);

  return NextResponse.json({ accounts, treasuries, categories });
}

async function PATCH__raw(request: Request) {
  const user = await requireAction("settings", "edit");
  if (!user) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const kind = body?.kind === "category" ? "category" : body?.kind === "treasury" ? "treasury" : null;
  const id = typeof body?.id === "string" ? body.id : "";
  const accountId = typeof body?.accountId === "string" && body.accountId ? body.accountId : null;
  if (!kind || !id) {
    return NextResponse.json({ error: "بيانات الربط غير مكتملة.", code: "VALIDATION_FAILED" }, { status: 400 });
  }

  if (kind === "treasury") {
    const treasury = await prisma.treasury.findUnique({ where: { id }, select: { companyId: true } });
    if (!treasury?.companyId) {
      return NextResponse.json({ error: "الخزينة غير موجودة.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(user as CompanyScopedActor, treasury.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    if (accountId) {
      const account = await prisma.account.findFirst({
        where: { id: accountId, companyId: treasury.companyId },
        select: { id: true },
      });
      if (!account) {
        return NextResponse.json({ error: "الحساب المختار لا يخص نفس الشركة.", code: "ACCOUNT_COMPANY_MISMATCH" }, { status: 400 });
      }
    }
    await prisma.treasury.update({ where: { id }, data: { accountId } });
  } else {
    const category = await prisma.expenseCategory.findUnique({ where: { id }, select: { companyId: true } });
    if (!category) {
      return NextResponse.json({ error: "تصنيف المصروف غير موجود.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(user as CompanyScopedActor, category.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    if (accountId) {
      const account = await prisma.account.findFirst({
        where: { id: accountId, companyId: category.companyId },
        select: { id: true },
      });
      if (!account) {
        return NextResponse.json({ error: "الحساب المختار لا يخص نفس الشركة.", code: "ACCOUNT_COMPANY_MISMATCH" }, { status: 400 });
      }
    }
    await prisma.expenseCategory.update({ where: { id }, data: { accountId } });
  }

  return NextResponse.json({ ok: true });
}

export const GET = withApiErrors(GET__raw);
export const PATCH = withApiErrors(PATCH__raw);
