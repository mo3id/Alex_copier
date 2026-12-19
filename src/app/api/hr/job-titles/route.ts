import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { Prisma } from "@/generated/prisma/client";
import {
  canViewCompanyReport,
  companyScopeFilter,
  reportCompanyIds,
  resolveCompanyId,
} from "@/lib/company-scope";
import { dedupeJobTitles } from "@/lib/hr-department-summary";

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrSettings");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const where: Prisma.JobTitleWhereInput = {};
    const requestedCompanyId = searchParams.get("companyId");
    const allowed = reportCompanyIds(actor);

    if (!requestedCompanyId || requestedCompanyId === "all") {
      if (allowed && allowed.length === 1) where.companyId = allowed[0];
      else if (allowed) where.companyId = { in: allowed };
    } else if (canViewCompanyReport(actor, requestedCompanyId)) {
      where.companyId = requestedCompanyId;
    } else {
      const scopeCompanyId = companyScopeFilter(actor, requestedCompanyId);
      if (scopeCompanyId) where.companyId = scopeCompanyId;
    }

    const titles = await prisma.jobTitle.findMany({
      where,
      orderBy: { title: "asc" },
      include: {
        _count: { select: { Employees: true } },
        Department: { select: { id: true, name: true, nameAr: true } },
      },
    });

    return NextResponse.json(dedupeJobTitles(titles));
  } catch (error) {
    console.error("GET /api/hr/job-titles error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrSettings", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { title, titleAr } = body;
    // The form asks for this code and requires it. It had nowhere to go.
    const code = typeof body.code === "string" && body.code.trim() ? body.code.trim() : null;
    const companyId = resolveCompanyId(actor, body.companyId);

    if (!title || !companyId) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The dialog sends the department with the title. It used to be dropped.
    let departmentId: string | null = null;
    if (typeof body.departmentId === "string" && body.departmentId.trim() !== "") {
      const department = await prisma.department.findFirst({
        where: { id: body.departmentId.trim(), companyId },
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

    const jobTitle = await prisma.jobTitle.create({
      data: {
        departmentId,
        code,
        title,
        titleAr: titleAr || null,
        companyId,
      },
    });

    return NextResponse.json(jobTitle, { status: 201 });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json(
        { error: "كود المسمى الوظيفي مستخدم بالفعل في نفس الشركة — اختار كوداً غيره", code: "DUPLICATE_JOB_TITLE_CODE" },
        { status: 409 },
      );
    }
    console.error("POST /api/hr/job-titles error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
