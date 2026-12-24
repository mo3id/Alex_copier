import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("finance", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.expenseCategory.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    const foreignCategory = crossCompanyResponse(actor as CompanyScopedActor, existing.companyId);
    if (foreignCategory) return foreignCategory;


    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ error: "اسم الفئة مطلوب" }, { status: 400 });
    }

    const category = await prisma.expenseCategory.update({
      where: { id },
      data: { name },
      include: { company: { select: { id: true, name: true } } },
    });
    return NextResponse.json(category);
  } catch (error) {
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[expense-categories:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("finance", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.expenseCategory.findUnique({ where: { id }, select: { id: true, name: true, companyId: true } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    const foreignCategory = crossCompanyResponse(actor as CompanyScopedActor, existing.companyId);
    if (foreignCategory) return foreignCategory;


    // A category is the key every expense report groups by. Deleting one that
    // already carries vouchers would silently drop them out of those reports
    // (the FK is ON DELETE SET NULL), so refuse and say what to do instead.
    const used = await prisma.expense.findMany({
      where: { categoryId: id },
      select: { amount: true },
    });
    if (used.length > 0) {
      const total = used.reduce((sum, row) => sum + (row.amount || 0), 0);
      const amountAr = new Intl.NumberFormat("en-US").format(Math.round(total));
      return NextResponse.json(
        {
          error: `مش ممكن تحذف الفئة «${existing.name}» — عليها ${used.length} مصروف بإجمالي ${amountAr} ج.م. غيّر فئة المصروفات دي الأول أو سيبها.`,
          code: "CATEGORY_IN_USE",
          usage: { count: used.length, total },
        },
        { status: 409 }
      );
    }

    await prisma.expenseCategory.delete({ where: { id } });
    return NextResponse.json({ message: "تم الحذف" });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
