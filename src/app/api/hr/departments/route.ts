import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { Prisma } from "@/generated/prisma/client";
import { companyScopeFilter, resolveCompanyId } from "@/lib/company-scope";

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrSettings");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const where: Prisma.DepartmentWhereInput = {};
    const scopeCompanyId = companyScopeFilter(actor, searchParams.get("companyId"));
    if (scopeCompanyId) where.companyId = scopeCompanyId;

    const [departments, noDepartmentCount] = await Promise.all([
      prisma.department.findMany({
        where,
        orderBy: { name: "asc" },
        include: {
          _count: { select: { Employees: true } },
        },
      }),
      prisma.employee.count({ where: { departmentId: null, ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}) } }),
    ]);

    return NextResponse.json({ departments, noDepartmentCount });
  } catch (error) {
    console.error("GET /api/hr/departments error:", error);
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
    const { code, name, nameAr, managerId } = body;
    const companyId = resolveCompanyId(actor, body.companyId);

    if (!code || !name || !companyId) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // A company id that does not exist used to reach the foreign key and come
    // back as a generic 500, which names neither the field nor the reason.
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json(
        { error: "الشركة غير موجودة — اختر شركة من القائمة.", code: "COMPANY_NOT_FOUND", field: "companyId" },
        { status: 400 },
      );
    }

    // The manager has to be a real employee of the same company. The column is
    // now a foreign key, but a key alone would accept an employee from another
    // company, and the screen would then show a manager the company cannot see.
    if (managerId !== undefined && managerId !== null && String(managerId).trim()) {
      const manager = await prisma.employee.findUnique({
        where: { id: String(managerId).trim() },
        select: { id: true, companyId: true },
      });
      if (!manager || manager.companyId !== companyId) {
        return NextResponse.json(
          { error: "المدير المختار مش موظف في نفس الشركة. اختر موظفاً من قائمة الشركة.", code: "MANAGER_NOT_IN_COMPANY", field: "managerId" },
          { status: 400 },
        );
      }
    }

    const existing = await prisma.department.findUnique({
      where: { companyId_code: { companyId, code } },
    });

    if (existing) {
      // The rule is per company: ACC exists once in each company, which is why
      // the table shows the same code on several rows. Saying so stops the user
      // from hunting for a duplicate they cannot see on their own company.
      return NextResponse.json(
        {
          error: `كود القسم «${code}» مستخدم بالفعل في هذه الشركة. الأكواد فريدة داخل الشركة الواحدة، ويمكن استخدام نفس الكود في شركة أخرى.`,
          code: "DUPLICATE_DEPARTMENT_CODE",
        },
        { status: 400 },
      );
    }

    const department = await prisma.department.create({
      data: {
        code,
        name,
        nameAr: nameAr || null,
        managerId: managerId || null,
        companyId,
      },
    });

    return NextResponse.json(department, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/departments error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
