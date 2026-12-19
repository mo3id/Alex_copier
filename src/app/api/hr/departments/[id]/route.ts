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
    const existing = await prisma.department.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "القسم غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا القسم يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const denied = crossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    const body = await request.json();
    const code = typeof body.code === "string" && body.code.trim() ? body.code.trim() : existing.code;
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name;
    const nameAr = body.nameAr !== undefined ? (body.nameAr ? String(body.nameAr).trim() : null) : existing.nameAr;

    // A manager sent on an edit must also be a real employee of this company.
    let nextManagerId: string | null | undefined = undefined;
    if ("managerId" in body) {
      const raw = body.managerId;
      if (raw === null || raw === "" || raw === undefined) {
        nextManagerId = null;
      } else {
        const manager = await prisma.employee.findUnique({
          where: { id: String(raw).trim() },
          select: { id: true, companyId: true },
        });
        if (!manager || manager.companyId !== existing.companyId) {
          return NextResponse.json(
            { error: "المدير المختار مش موظف في نفس الشركة. اختر موظفاً من قائمة الشركة.", code: "MANAGER_NOT_IN_COMPANY", field: "managerId" },
            { status: 400 },
          );
        }
        nextManagerId = manager.id;
      }
    }

    if (code !== existing.code) {
      const dup = await prisma.department.findUnique({
        where: { companyId_code: { companyId: existing.companyId, code } },
        select: { id: true },
      });
      if (dup) {
        return NextResponse.json(
          {
            error: `كود القسم «${String(body.code)}» مستخدم بالفعل في هذه الشركة. الأكواد فريدة داخل الشركة الواحدة.`,
            code: "DUPLICATE_DEPARTMENT_CODE",
          },
          { status: 400 },
        );
      }
    }

    const updated = await prisma.department.update({
      where: { id },
      data: { code, name, nameAr, ...(nextManagerId === undefined ? {} : { managerId: nextManagerId }) },
    });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("PUT /api/hr/departments/[id] error:", error);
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
    const existing = await prisma.department.findUnique({
      where: { id },
      include: { _count: { select: { Employees: true } } },
    });
    if (!existing) {
      return NextResponse.json({ error: "القسم غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    const denied = crossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    if (existing._count.Employees > 0) {
      return NextResponse.json(
        { error: "لا يمكن حذف قسم يحتوي على موظفين", code: "DEPARTMENT_HAS_EMPLOYEES" },
        { status: 400 },
      );
    }

    await prisma.department.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/hr/departments/[id] error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
