import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  canActOnCompany,
  companyScopeFilter,
  isGroupLevelActor,
} from "@/lib/company-scope";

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
  const requestedCompanyId = searchParams.get("companyId")?.trim() || null;
  if (requestedCompanyId && !canActOnCompany(user, requestedCompanyId)) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }
  const scopedCompanyId = companyScopeFilter(user, requestedCompanyId);
  const includeInactive = searchParams.get("includeInactive") === "true";
  const includeShared = searchParams.get("includeShared") === "true";

  const where = {
    ...(scopedCompanyId
      ? includeShared
        ? { OR: [{ companyId: scopedCompanyId }, { companyId: null }] }
        : { companyId: scopedCompanyId }
      : {}),
    ...(includeInactive ? {} : { isActive: true }),
  };

  const treasuries = await prisma.treasury.findMany({
    where,
    include: {
      company: { select: { id: true, name: true, nameAr: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ isDefault: "desc" }, { companyId: "asc" }, { createdAt: "asc" }],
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
  const groupActor = isGroupLevelActor(actor);
  const rawCompanyId =
    typeof body.companyId === "string" && body.companyId.trim() ? body.companyId.trim() : null;

  // Shared group treasury (companyId = null) is allowed only for group-level actors.
  // Company-scoped actors default to their own company when companyId is omitted,
  // and receive 403 if they explicitly try to create a treasury for another company.
  let companyId: string | null = rawCompanyId;
  if (rawCompanyId) {
    if (!canActOnCompany(actor, rawCompanyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }
  } else if (!groupActor) {
    companyId = actor.companyId ?? null;
    if (!companyId) {
      return NextResponse.json(
        { error: "الشركة واسم الخزينة مطلوبان", code: "TREASURY_FIELDS_REQUIRED" },
        { status: 400 },
      );
    }
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const type = ["CASH", "BANK", "CUSTODY"].includes(body.type) ? body.type : "CASH";
  const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : "EGP";
  const openingBalance = Number(body.openingBalance ?? 0);
  const allowNegative = typeof body.allowNegative === "boolean" ? body.allowNegative : true;
  const isDefault = Boolean(body.isDefault);
  const notes = typeof body.notes === "string" ? body.notes.trim() || null : null;

  if (!name) {
    return NextResponse.json(
      { error: "اسم الخزينة مطلوب", code: "TREASURY_FIELDS_REQUIRED" },
      { status: 400 },
    );
  }
  if (!Number.isFinite(openingBalance)) {
    return NextResponse.json({ error: "الرصيد الافتتاحي غير صالح", code: "INVALID_BALANCE" }, { status: 400 });
  }

  if (companyId) {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
    }
  }

  const finalCode =
    code || `${type}-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;

  const existingCode = await prisma.treasury.findFirst({
    where: { companyId, code: finalCode },
    select: { id: true },
  });
  if (existingCode) {
    return NextResponse.json(
      { error: "يوجد خزينة بنفس الكود مسبقاً", code: "DUPLICATE_TREASURY_CODE" },
      { status: 409 },
    );
  }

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

