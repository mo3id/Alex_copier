import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canAccessSharedTreasury, canActInTreasuryCompany } from "@/lib/company-scope";

async function PATCH__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "edit");
  if (!actor) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { id } = await params;
  const existing = await prisma.treasury.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "الخزينة غير موجودة", code: "TREASURY_NOT_FOUND" }, { status: 404 });
  }
  const allowed =
    existing.companyId === null ? canAccessSharedTreasury(actor) : canActInTreasuryCompany(actor, existing.companyId);
  if (!allowed) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const body = await request.json();
  const data: Record<string, unknown> = {};

  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim();
  if (["CASH", "BANK", "CUSTODY"].includes(body.type)) data.type = body.type;
  if (typeof body.allowNegative === "boolean") data.allowNegative = body.allowNegative;
  if (typeof body.isActive === "boolean") data.isActive = body.isActive;
  if (typeof body.isDefault === "boolean") data.isDefault = body.isDefault;
  if ("notes" in body) data.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;

  const updated = await prisma.$transaction(async (tx) => {
    if (body.isDefault === true) {
      await tx.treasury.updateMany({
        where: { companyId: existing.companyId, isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
    }
    return tx.treasury.update({
      where: { id },
      data,
      include: {
        company: { select: { id: true, name: true, nameAr: true } },
        _count: { select: { transactions: true } },
      },
    });
  });

  return NextResponse.json(updated);
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "delete");
  if (!actor) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { id } = await params;
  const existing = await prisma.treasury.findUnique({
    where: { id },
    include: { _count: { select: { transactions: { where: { isDeleted: false } } } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "الخزينة غير موجودة", code: "TREASURY_NOT_FOUND" }, { status: 404 });
  }
  const allowed =
    existing.companyId === null ? canAccessSharedTreasury(actor) : canActInTreasuryCompany(actor, existing.companyId);
  if (!allowed) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);
  const force = searchParams.get("force") === "true";

  if (existing._count.transactions > 0 && !force) {
    // Soft-deactivate instead of deleting when transactions exist unless force=true is passed
    const deactivated = await prisma.treasury.update({
      where: { id },
      data: { isActive: false, isDefault: false },
    });
    return NextResponse.json({ deactivated: true, treasury: deactivated });
  }

  await prisma.treasury.delete({ where: { id } });
  return NextResponse.json({ deleted: true, deletedTransactions: existing._count.transactions });
}

export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);

