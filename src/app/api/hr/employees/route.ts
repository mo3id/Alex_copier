import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { Prisma } from "@/generated/prisma/client";
import { enumFilter } from "@/lib/enum-filter";
import { EMPLOYMENT_STATUSES } from "@/lib/hr/hr-statuses";
import { isValidEmployeeCode, normalizeDigits } from "@/lib/hr-employee-code";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import {
  canViewCompanyReport,
  companyScopeFilter,
  reportCompanyIds,
} from "@/lib/company-scope";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";
import {
  employeeCrossCompanyResponse,
  resolveEmployeeCompanyId,
} from "@/lib/services/hr/company-scope";

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrEmployees");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const departmentId = searchParams.get("departmentId");
    const status = enumFilter(searchParams.get("status"), EMPLOYMENT_STATUSES);

    const where: Prisma.EmployeeWhereInput = {};
    const requestedCompanyId = searchParams.get("companyId");
    let scopeCompanyId: string | { in: string[] } | undefined;

    if (!requestedCompanyId || requestedCompanyId === "all") {
      const allowed = reportCompanyIds(actor);
      if (allowed && allowed.length === 1) scopeCompanyId = allowed[0];
      else if (allowed) scopeCompanyId = { in: allowed };
    } else if (canViewCompanyReport(actor, requestedCompanyId)) {
      scopeCompanyId = requestedCompanyId;
    } else {
      const fallback = companyScopeFilter(actor, requestedCompanyId);
      if (fallback) scopeCompanyId = fallback;
    }

    if (scopeCompanyId) where.companyId = scopeCompanyId;
    if (departmentId) where.departmentId = departmentId;
    if (status) where.status = status;

    if (search) {
      where.OR = [
        { code: { contains: search, mode: "insensitive" } },
        { fullName: { contains: search, mode: "insensitive" } },
        { fullNameAr: { contains: search, mode: "insensitive" } },
        { phone: { contains: search } },
        { nationalId: { contains: search } },
      ];
    }

    const employees = await prisma.employee.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { code: "desc" }],
      include: {
        JobTitle: { select: { id: true, title: true, titleAr: true } },
        Shift: { select: { id: true, name: true, startTime: true, endTime: true } },
        User: { select: { id: true, phone: true, name: true, role: true } },
      },
    });

    return NextResponse.json(employees);
  } catch (error) {
    console.error("GET /api/hr/employees error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrEmployees", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }
    // A field this route does not read used to be dropped in silence: a caller
    // sending annualLeaveBalance got the 21-day default and believed it had set
    // 3. Refuse what is not read, and read the balances an employee can start
    // with.
    const unknownField = rejectUnknownFields(body, [
      "code",
      "fingerprintId",
      "fullName",
      "fullNameAr",
      "nationalId",
      "phone",
      "email",
      "hireDate",
      "employmentType",
      "status",
      "baseSalary",
      "jobTitleId",
      "shiftId",
      "userId",
      "engineerId",
      "notes",
      "companyId",
      "annualLeaveBalance",
      "sickLeaveBalance",
      "emergencyLeaveBalance",
    ]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }
    const {
      fingerprintId,
      fullName,
      fullNameAr,
      nationalId,
      phone,
      email,
      hireDate,
      employmentType,
      status,
      baseSalary,
      jobTitleId,
      shiftId,
      userId,
      engineerId,
      notes,
    } = body;
    {
      const tooLong = nameTooLong(fullName, "اسم الموظف");
      if (tooLong) return NextResponse.json(tooLong, { status: 400 });
      const tooLongAr = nameTooLong(fullNameAr, "اسم الموظف بالعربي", "fullNameAr");
      if (tooLongAr) return NextResponse.json(tooLongAr, { status: 400 });
    }
    // Normalised below, so it cannot be a const binding of the body value.
    let code = body.code;

    const requestedCompanyId = typeof body.companyId === "string" ? body.companyId.trim() : body.companyId;
    if (requestedCompanyId) {
      const denied = employeeCrossCompanyResponse(actor, requestedCompanyId);
      if (denied) return denied;
    }
    const companyId = resolveEmployeeCompanyId(actor, requestedCompanyId);

    if (!code || !fullName || !hireDate || !companyId) {
      return NextResponse.json(
        { error: "كود الموظف، الاسم الكامل، تاريخ التعيين، والشركة مطلوبة" },
        { status: 400 }
      );
    }

    // One code shape for everyone. Digits typed in Arabic-Indic form ("٤٠")
    // are converted, and anything that is still not EMP-NNN is refused with the
    // reason, instead of being saved next to EMP-042 as a second system.
    const normalizedCode = normalizeDigits(String(code).trim());
    if (!isValidEmployeeCode(normalizedCode)) {
      return NextResponse.json(
        { error: "كود الموظف لازم يكون بالشكل EMP-001", code: "INVALID_EMPLOYEE_CODE" },
        { status: 400 }
      );
    }
    code = normalizedCode;

    // The balances arrive from the form, so a value that is not a number is a
    // refusal naming the field rather than a silent default.
    type LeaveBalanceField = "annualLeaveBalance" | "sickLeaveBalance" | "emergencyLeaveBalance";
    const leaveBalanceFields: Array<[LeaveBalanceField, unknown]> = [
      ["annualLeaveBalance", body.annualLeaveBalance],
      ["sickLeaveBalance", body.sickLeaveBalance],
      ["emergencyLeaveBalance", body.emergencyLeaveBalance],
    ];
    const leaveBalances: Partial<Record<LeaveBalanceField, number>> = {};
    for (const [field, raw] of leaveBalanceFields) {
      if (raw === undefined || raw === null || String(raw).trim() === "") continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) {
        return NextResponse.json(
          { error: `قيمة ${field} غير صالحة — اكتب عدد أيام صفراً أو أكبر.`, code: "INVALID_LEAVE_BALANCE", field },
          { status: 400 },
        );
      }
      leaveBalances[field] = value;
    }

    // Duplicate check
    const existingCode = await prisma.employee.findUnique({ where: { code } });
    if (existingCode) {
      return NextResponse.json({ error: "كود الموظف مكرر" }, { status: 400 });
    }

    if (fingerprintId) {
      const existingFp = await prisma.employee.findUnique({ where: { fingerprintId } });
      if (existingFp) {
        return NextResponse.json({ error: "رقم البصمة مكرر" }, { status: 400 });
      }
    }

    const employee = await prisma.employee.create({
      data: {
        code,
        fingerprintId: fingerprintId || null,
        fullName,
        fullNameAr: fullNameAr || null,
        nationalId: nationalId || null,
        phone: phoneCheck.value || null,
        email: email || null,
        hireDate: new Date(hireDate),
        ...leaveBalances,
        employmentType: employmentType || "FULL_TIME",
        status: status || "ACTIVE",
        baseSalary: parseFloat(baseSalary || "0"),
        jobTitleId: jobTitleId || null,
        shiftId: shiftId || null,
        companyId,
        userId: userId || null,
        engineerId: engineerId || null,
        notes: notes || null,
      },
      include: {
        JobTitle: { select: { id: true, title: true, titleAr: true } },
        Shift: { select: { id: true, name: true } },
      },
    });

    await prisma.approvalLog.create({
      data: {
        userId: actor.id,
        action: "CREATE",
        entityType: "Employee",
        entityId: employee.id,
        notes: `Created employee ${employee.fullName} (${employee.code})`,
      },
    });

    return NextResponse.json(employee, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/employees error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
