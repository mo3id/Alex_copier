import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, resolveTreasuryListScope } from "@/lib/company-scope";

const MAINTENANCE_TYPES = [
  "MAINTENANCE",
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "VISIT",
  "WARRANTY",
] as const;

async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const scope = resolveTreasuryListScope(user, searchParams.get("companyId"));
  if (scope.forbidden) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }
  const companyId = scope.singleCompanyId;
  if (!companyId) {
    return NextResponse.json(
      { error: "يجب تحديد الشركة", code: "COMPANY_REQUIRED" },
      { status: 400 },
    );
  }
  if (!canActInTreasuryCompany(user, companyId)) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const [employees, investors, contracts, advances, loans] = await Promise.all([
    prisma.employee.findMany({
      where: { companyId },
      select: {
        id: true,
        code: true,
        fullName: true,
        fullNameAr: true,
        companyId: true,
        status: true,
      },
      orderBy: [{ fullNameAr: "asc" }, { fullName: "asc" }],
      take: 500,
    }),
    prisma.investor.findMany({
      where: { companyId, isActive: true },
      select: { id: true, name: true, companyId: true },
      orderBy: { name: "asc" },
      take: 500,
    }),
    prisma.contract.findMany({
      where: {
        contractType: { in: [...MAINTENANCE_TYPES, "RENTAL"] },
        customer: { ledgers: { some: { companyId } } },
      },
      select: {
        id: true,
        contractNumber: true,
        contractType: true,
        status: true,
        startDate: true,
        endDate: true,
        value: true,
        amountPaid: true,
        customer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.employeeAdvance.findMany({
      where: { companyId, status: "APPROVED", disbursedAt: null },
      select: {
        id: true,
        employeeId: true,
        amount: true,
        status: true,
        requestDate: true,
        disbursedAt: true,
        Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } },
      },
      orderBy: { requestDate: "desc" },
      take: 500,
    }),
    prisma.employeeLoan.findMany({
      where: { companyId, status: "APPROVED", disbursedAt: null },
      select: {
        id: true,
        employeeId: true,
        totalAmount: true,
        monthlyAmount: true,
        installmentCount: true,
        status: true,
        startDate: true,
        disbursedAt: true,
        Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } },
      },
      orderBy: { startDate: "desc" },
      take: 500,
    }),
  ]);

  return NextResponse.json({
    employees,
    investors,
    contracts,
    advances,
    loans,
  });
}

export const GET = withApiErrors(GET__raw);
