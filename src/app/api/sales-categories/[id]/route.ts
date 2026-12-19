import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { canViewCompanyReport } from "@/lib/company-scope";

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.salesCategory.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ error: "اسم الفئة مطلوب" }, { status: 400 });
    }

    // The edit dialog lets the company change, but this route only ever wrote
    // the name: the company was dropped in silence and the edit looked like it
    // did nothing at all. The company is now written too, after the same checks
    // the create path makes.
    let companyId = existing.companyId;
    if (body.companyId !== undefined && String(body.companyId) !== existing.companyId) {
      const targetCompanyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
      if (!targetCompanyId) {
        return NextResponse.json({ error: "الشركة مطلوبة", code: "VALIDATION_FAILED", field: "companyId" }, { status: 400 });
      }
      if (!canViewCompanyReport(actor, targetCompanyId)) {
        return NextResponse.json({ error: "مش ممكن تنقل الفئة لشركة مش تابعة لك", code: "CROSS_COMPANY" }, { status: 403 });
      }
      const company = await prisma.company.findUnique({ where: { id: targetCompanyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة — اختر شركة من القائمة.", code: "COMPANY_NOT_FOUND", field: "companyId" }, { status: 400 });
      }
      companyId = targetCompanyId;
    }

    // Two categories with the same name in one company are the same category.
    const duplicate = await prisma.salesCategory.findFirst({
      where: { companyId, name, NOT: { id } },
      select: { id: true },
    });
    if (duplicate) {
      return NextResponse.json({ error: "فيه فئة بنفس الاسم في نفس الشركة", code: "DUPLICATE_CATEGORY" }, { status: 409 });
    }

    const category = await prisma.salesCategory.update({
      where: { id },
      data: { name, companyId },
      include: { company: { select: { id: true, name: true } } },
    });
    return NextResponse.json(category);
  } catch (error) {
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[sales-categories:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("sales", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.salesCategory.findUnique({ where: { id }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    await prisma.salesCategory.delete({ where: { id } });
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
