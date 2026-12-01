import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany } from "@/lib/company-scope";
import { TreasuryError, reverseTreasuryTransaction } from "@/lib/treasury";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { id } = await params;
  const tx = await prisma.treasuryTransaction.findUnique({
    where: { id },
    include: {
      treasury: { select: { id: true, name: true, code: true, type: true, currency: true } },
      company: { select: { id: true, name: true, nameAr: true, address: true, phone: true } },
      customer: { select: { id: true, name: true, phone: true } },
      supplier: { select: { id: true, name: true, phone: true } },
      employee: { select: { id: true, code: true, fullName: true, fullNameAr: true, phone: true } },
      advance: { select: { id: true, amount: true, status: true } },
      loan: { select: { id: true, totalAmount: true, status: true } },
      investor: { select: { id: true, name: true, phone: true } },
      contract: {
        select: {
          id: true,
          contractNumber: true,
          contractType: true,
          value: true,
          amountPaid: true,
          customer: { select: { id: true, name: true } },
        },
      },
      expenseCategory: { select: { id: true, name: true } },
      createdByUser: { select: { id: true, name: true } },
      postedByUser: { select: { id: true, name: true } },
    },
  });

  if (!tx) {
    return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });
  }
  if (!canActInTreasuryCompany(user, tx.companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
  }

  return NextResponse.json(tx);
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "add");
  if (!actor) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const action = body.action || "reverse";

    const existing = await prisma.treasuryTransaction.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }

    if (action === "reverse") {
      if (body.reason !== undefined && typeof body.reason !== "string") {
        return NextResponse.json({ error: "سبب الإلغاء يجب أن يكون نصاً", code: "INVALID_REASON" }, { status: 400 });
      }
      const reversal = await prisma.$transaction((tx) =>
        reverseTreasuryTransaction(tx, id, actor.id, body.reason?.trim()),
      );
      return NextResponse.json(reversal, { status: 201 });
    }

    return NextResponse.json({ error: "إجراء غير مدعوم", code: "INVALID_ACTION" }, { status: 400 });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

