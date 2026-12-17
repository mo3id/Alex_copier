import { withApiErrors } from "@/lib/api-errors";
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
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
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
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const body = await request.json();
    const { title, titleAr } = body;
    const companyId = resolveCompanyId(actor, body.companyId);

    if (!title || !companyId) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const jobTitle = await prisma.jobTitle.create({
      data: {
        title,
        titleAr: titleAr || null,
        companyId,
      },
    });

    return NextResponse.json(jobTitle, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/job-titles error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
