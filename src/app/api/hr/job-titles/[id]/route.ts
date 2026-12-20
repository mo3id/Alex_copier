import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/services/hr/company-scope";
import { canViewCompanyReport } from "@/lib/company-scope";

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("hrSettings", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.jobTitle.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المسمى الوظيفي غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المسمى يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const denied = crossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    const body = await request.json();
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : existing.title;
    const titleAr = body.titleAr !== undefined ? (body.titleAr ? String(body.titleAr).trim() : null) : existing.titleAr;
    const code =
      body.code !== undefined
        ? (typeof body.code === "string" && body.code.trim() ? body.code.trim() : null)
        : existing.code;

    // The department is part of the title, so an edit that changes it writes it.
    let departmentId: string | null = existing.departmentId;
    if (body.departmentId !== undefined) {
      const raw = typeof body.departmentId === "string" ? body.departmentId.trim() : "";
      if (raw === "") {
        departmentId = null;
      } else {
        const department = await prisma.department.findFirst({
          where: { id: raw, companyId: existing.companyId },
          select: { id: true },
        });
        if (!department) {
          return NextResponse.json(
            { error: "القسم المختار مش تابع لنفس الشركة — اختار قسم من نفس الشركة.", code: "DEPARTMENT_NOT_IN_COMPANY", field: "departmentId" },
            { status: 400 },
          );
        }
        departmentId = department.id;
      }
    }

    const updated = await prisma.jobTitle.update({
      where: { id },
      data: { code, title, titleAr, departmentId },
    });
    return NextResponse.json(updated);
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json(
        { error: "كود المسمى الوظيفي مستخدم بالفعل في نفس الشركة — اختار كوداً غيره", code: "DUPLICATE_JOB_TITLE_CODE" },
        { status: 409 },
      );
    }
    console.error("PUT /api/hr/job-titles/[id] error:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("hrSettings", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const existing = await prisma.jobTitle.findUnique({
      where: { id },
      include: { _count: { select: { Employees: true } } },
    });
    if (!existing) {
      return NextResponse.json({ error: "المسمى الوظيفي غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    const denied = crossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    if (existing._count.Employees > 0) {
      return NextResponse.json(
        { error: "لا يمكن حذف مسمى وظيفي مرتبط بموظفين", code: "JOB_TITLE_HAS_EMPLOYEES" },
        { status: 400 },
      );
    }
    await prisma.jobTitle.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/hr/job-titles/[id] error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
