import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  canAccessSharedTreasury,
  canActInTreasuryCompany,
  resolveTreasuryListScope,
} from "@/lib/company-scope";

async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { searchParams } = new URL(request.url);
  const requestedCompanyId = searchParams.get("companyId")?.trim() || null;
  const includeInactive = searchParams.get("includeInactive") === "true";
  const includeShared = searchParams.get("includeShared") === "true";

  const scope = resolveTreasuryListScope(user, requestedCompanyId, includeShared);
  if (scope.forbidden) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const companyFilter =
    scope.companyIds === null
      ? null
      : scope.companyIds.length === 1
        ? scope.companyIds[0]
        : { in: scope.companyIds };

  const companyWhere =
    companyFilter === null
      ? {}
      : scope.includeShared
        ? { OR: [{ companyId: companyFilter }, { companyId: null }] }
        : { companyId: companyFilter };

  // A box of an archived company is closed with it. It stays in the database
  // with its history, but it must not sit in the list money can move through,
  // and it must not be offered for a new voucher.
  const where = {
    AND: [
      companyWhere,
      includeInactive ? {} : { isActive: true },
      { OR: [{ companyId: null }, { company: { archivedAt: null } }] },
    ],
  };

  const treasuries = await prisma.treasury.findMany({
    where,
    include: {
      company: { select: { id: true, name: true, nameAr: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ isDefault: "desc" }, { companyId: "asc" }, { createdAt: "asc" }],
  });

  // `_count.transactions` counts every voucher ever, cancelled and deleted
  // included, and a screen that refuses a delete on that number can never remove
  // an empty treasury. The live count travels with each treasury so no caller
  // has to guess which number means "still moves money".
  const liveCounts = await prisma.treasuryTransaction.groupBy({
    by: ["treasuryId"],
    where: {
      treasuryId: { in: treasuries.map((treasury) => treasury.id) },
      isDeleted: false,
      status: { not: "CANCELLED" },
    },
    _count: { _all: true },
  });
  const liveByTreasury = new Map(liveCounts.map((row) => [row.treasuryId, row._count._all]));

  return NextResponse.json(
    treasuries.map((treasury) => ({
      ...treasury,
      activeTransactionsCount: liveByTreasury.get(treasury.id) ?? 0,
    })),
  );
}

async function POST__raw(request: Request) {
  const actor = await requireAction("treasury", "add");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const body = await request.json();
  const rawCompanyId =
    typeof body.companyId === "string" && body.companyId.trim() ? body.companyId.trim() : null;

  let companyId: string | null = rawCompanyId;
  if (rawCompanyId) {
    if (!canActInTreasuryCompany(actor, rawCompanyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }
  } else if (!canAccessSharedTreasury(actor)) {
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

  const created = await auditTransaction(async (tx) => {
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

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
