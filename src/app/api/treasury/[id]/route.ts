import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canAccessSharedTreasury, canActInTreasuryCompany } from "@/lib/company-scope";

async function PATCH__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "edit");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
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

  const updated = await auditTransaction(async (tx) => {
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
    return authFailure(authed);
  }

  const { id } = await params;
  const existing = await prisma.treasury.findUnique({
    where: { id },
    // Only vouchers that still move money block a delete. A cancelled or
    // soft-deleted voucher is history: counting it made a treasury with a
    // zero balance and no live movement impossible to delete, and the message
    // then said it had «1 حركة سارية» while the list showed none.
    include: {
      _count: {
        select: { transactions: { where: { isDeleted: false, status: { not: "CANCELLED" } } } },
      },
    },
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

  // The default treasury is the one every screen posts to when nobody picks a
  // box, so deleting it leaves the company unable to take money. It is changed
  // in the company settings, never deleted from a card. (A wrong id reached this
  // route once and removed the default treasury; the guard makes that impossible
  // whatever the screen sends.)
  if (existing.isDefault) {
    return NextResponse.json(
      {
        error: `الخزينة «${existing.name}» هي الخزينة الافتراضية، ومش بتتحذف. لو مش عايزها افتراضية، غيّر الافتراضية من إعدادات الشركة الأول، وبعدها تقدر تحذفها.`,
        code: "DEFAULT_TREASURY_PROTECTED",
      },
      { status: 409 },
    );
  }

  const { searchParams } = new URL(request.url);
  const force = searchParams.get("force") === "true";

  if (existing._count.transactions > 0 && !force) {
    // Soft-deactivate instead of deleting when transactions exist unless
    // force=true is passed. The response says so, with the count and the way
    // through, so a caller cannot believe the treasury was erased.
    const deactivated = await prisma.treasury.update({
      where: { id },
      data: { isActive: false, isDefault: false },
    });
    return NextResponse.json({
      deactivated: true,
      treasury: deactivated,
      code: "TREASURY_DEACTIVATED",
      usage: [{ key: "transactions", label: "حركات خزينة سارية", count: existing._count.transactions }],
      message: `تم تعطيل الخزينة «${existing.name}» بدل حذفها لأنها تحتوي على ${existing._count.transactions} حركة خزينة سارية. لن تظهر في القوائم، وبياناتها باقية. لحذفها نهائياً احذف حركاتها أو اعكسها أولاً.`,
    });
  }

  // force=true used to delete the treasury and leave its live vouchers behind,
  // pointing at a treasury that no longer exists. The invoice behind such a
  // receipt could then never be deleted, because deleting it asks for a
  // reversal of a voucher nobody can reach. Refusing here is the option that
  // cannot lose money: the vouchers stay, and the way through is to reverse or
  // delete them first.
  if (existing._count.transactions > 0) {
    return NextResponse.json(
      {
        error: `لا يمكن حذف الخزينة «${existing.name}» نهائياً وفيها ${existing._count.transactions} حركة سارية. اعكس الحركات أو احذفها أولاً، وبعدها احذف الخزينة.`,
        code: "TREASURY_HAS_LIVE_VOUCHERS",
        usage: [{ key: "transactions", label: "حركات خزينة سارية", count: existing._count.transactions }],
      },
      { status: 409 },
    );
  }

  // The relation cascades, so every cancelled or soft-deleted voucher this
  // treasury holds goes with it. Those rows are the only record of what was
  // cancelled and why, so they are written to the change log first: the log keeps
  // the number, the kind, the amount, the state, the date and the company of each
  // one, and the delete leaves a trace even though the rows do not.
  const doomed = await prisma.treasuryTransaction.findMany({
    where: { treasuryId: id, OR: [{ isDeleted: true }, { status: "CANCELLED" }] },
    take: 200,
    select: {
      voucherNumber: true,
      voucherType: true,
      direction: true,
      amount: true,
      status: true,
      transactionDate: true,
      companyId: true,
      description: true,
    },
  });
  if (doomed.length > 0) {
    await recordAudit(prisma as never, {
      entity: "Treasury",
      entityId: id,
      action: "DELETE",
      companyId: existing.companyId ?? doomed[0]?.companyId ?? null,
      before: {
        treasury: { name: existing.name, code: existing.code ?? null },
        reason: "حذف خزينة — السندات الملغية والمحذوفة اتمسحت معاها",
        deletedRecords: doomed.map((row) => ({
          voucherNumber: row.voucherNumber,
          voucherType: row.voucherType,
          direction: row.direction,
          amount: row.amount,
          status: row.status,
          date: row.transactionDate,
          companyId: row.companyId,
          description: row.description,
        })),
        deletedCount: doomed.length,
      },
    });
  }

  await prisma.treasury.delete({ where: { id } });
  return NextResponse.json({ deleted: true, deletedTransactions: existing._count.transactions });
}

export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
