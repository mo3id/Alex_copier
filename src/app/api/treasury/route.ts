import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  canActOnCompany,
  companyScopeFilter,
  resolveCompanyId,
} from "@/lib/company-scope";
import { ensureDefaultTreasury } from "@/lib/treasury";

async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const requestedCompanyId = searchParams.get("companyId");
  const scopedCompanyId = companyScopeFilter(user, requestedCompanyId);
  const includeInactive = searchParams.get("includeInactive") === "true";

  // Ensure each accessible company has a default main treasury ready to use.
  const companies = await prisma.company.findMany({
    where: scopedCompanyId ? { id: scopedCompanyId } : { isActive: true },
    select: { id: true },
  });

  await prisma.$transaction(async (tx) => {
    for (const c of companies) {
      await ensureDefaultTreasury(tx, c.id);
    }
  });

  const treasuries = await prisma.treasury.findMany({
    where: {
      ...(scopedCompanyId ? { companyId: scopedCompanyId } : {}),
      ...(includeInactive ? {} : { isActive: true }),
    },
    include: {
      company: { select: { id: true, name: true, nameAr: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ companyId: "asc" }, { isDefault: "desc" }, { createdAt: "asc" }],
  });

  return NextResponse.json(treasuries);
}

async function POST__raw(request: Request) {
  const actor = await requireAction("treasury", "add");
  if (!actor) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const body = await request.json();
  const companyId = resolveCompanyId(actor, typeof body.companyId === "string" ? body.companyId : null);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const type = ["CASH", "BANK", "CUSTODY"].includes(body.type) ? body.type : "CASH";
  const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : "EGP";
  const openingBalance = Number(body.openingBalance ?? 0);
  const allowNegative = typeof body.allowNegative === "boolean" ? body.allowNegative : true;
  const isDefault = Boolean(body.isDefault);
  const notes = typeof body.notes === "string" ? body.notes.trim() || null : null;

  if (!companyId || !name) {
    return NextResponse.json(
      { error: "الشركة واسم الخزينة مطلوبان", code: "TREASURY_FIELDS_REQUIRED" },
      { status: 400 },
    );
  }
  if (!canActOnCompany(actor, companyId)) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }
  if (!Number.isFinite(openingBalance)) {
    return NextResponse.json({ error: "الرصيد الافتتاحي غير صالح", code: "INVALID_BALANCE" }, { status: 400 });
  }

  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!company) {
    return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
  }

  const finalCode = code || `${type}-${Date.now().toString().slice(-4)}`;

  const created = await prisma.$transaction(async (tx) => {
    if (isDefault) {
      await tx.treasury.updateMany({
        where: { companyId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.treasury.create({
      data: {
        companyId,
        code: finalCode,
        name,
        type,
        currency,
        openingBalance,
        currentBalance: openingBalance,
        allowNegative,
        isDefault,
        isActive: true,
        notes,
      },
      include: {
        company: { select: { id: true, name: true, nameAr: true } },
        _count: { select: { transactions: true } },
      },
    });
  });

  return NextResponse.json(created, { status: 201 });
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

