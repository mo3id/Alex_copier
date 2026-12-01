import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  canViewCompanyReport,
  companyScopeFilter,
  isGroupLevelActor,
  reportCompanyIds,
  type CompanyScopedActor,
} from "@/lib/company-scope";

/**
 * Company scoping for the HR module.
 *
 * Every employee belongs to exactly one company (`Employee.companyId` is
 * NOT NULL), and every HR record — advance, loan, bonus, penalty, payroll
 * run — belongs to a company too.
 *
 * Actors may work across:
 * 1. All companies when `isGroupLevelActor(actor)` (GENERAL_MANAGER / no home company);
 * 2. All companies explicitly granted via `UserCompanyAccess` (`companyAccessIds`);
 * 3. Their single home `companyId` when no explicit grants exist.
 */

export type { CompanyScopedActor };

/**
 * 403 when the record belongs to a company outside the actor's allowed HR scope.
 */
export function crossCompanyResponse(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): NextResponse | null {
  if (!canActOnEmployeeCompany(actor, companyId)) {
    return NextResponse.json(
      { error: "هذا السجل يخص شركة أخرى", code: "CROSS_COMPANY" },
      { status: 403 },
    );
  }
  return null;
}

/**
 * Resolves the Prisma companyId filter for HR list queries (`employees`,
 * `advances`, `loans`, `bonuses`, `penalties`, `payroll`) respecting `UserCompanyAccess`.
 */
export function hrCompanyListFilter(
  actor: CompanyScopedActor,
  requestedCompanyId?: string | null
): string | { in: string[] } | undefined {
  const req = requestedCompanyId?.trim() || null;
  if (!req || req === "all") {
    const allowed = reportCompanyIds(actor);
    if (!allowed) return undefined;
    return allowed.length === 1 ? allowed[0] : { in: allowed };
  }
  if (canViewCompanyReport(actor, req)) return req;
  return companyScopeFilter(actor, req) ?? undefined;
}

/**
 * Employees list respects explicit multi-company grants (`UserCompanyAccess`),
 * so accounts such as group accountants or multi-company HR managers see
 * employees across all granted companies and must also be able to create,
 * view, update, transfer, and remove those employees.
 */
export function canActOnEmployeeCompany(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): boolean {
  if (!companyId) return true;
  if (isGroupLevelActor(actor)) return true;
  return canViewCompanyReport(actor, companyId);
}

/**
 * 403 when an employee belongs to a company outside the actor's allowed
 * home company / `UserCompanyAccess` companies.
 */
export function employeeCrossCompanyResponse(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): NextResponse | null {
  if (!canActOnEmployeeCompany(actor, companyId)) {
    return NextResponse.json(
      { error: "هذا السجل يخص شركة أخرى", code: "CROSS_COMPANY" },
      { status: 403 },
    );
  }
  return null;
}

/**
 * Resolves the target companyId when creating an employee, allowing multi-company
 * actors (e.g. via `UserCompanyAccess`) to choose any of their granted companies.
 */
export function resolveEmployeeCompanyId(
  actor: CompanyScopedActor,
  requested?: string | null
): string | null {
  const trimmed = requested?.trim() || null;
  if (isGroupLevelActor(actor)) return trimmed || actor.companyId || null;

  const allowed = reportCompanyIds(actor);
  if (allowed === null) return trimmed || actor.companyId || null;
  if (trimmed && allowed.includes(trimmed)) return trimmed;
  return allowed[0] ?? actor.companyId ?? trimmed ?? null;
}

/**
 * Looks an employee up inside one company only. Returns null when the
 * employee does not exist there — which covers both "no such employee" and
 * "the employee belongs to another company", because the caller must not be
 * able to tell the two apart.
 */
export async function findEmployeeInCompany(
  employeeId: string,
  companyId: string | { in: string[] }
) {
  return prisma.employee.findFirst({
    where: { id: employeeId, companyId },
    select: {
      id: true,
      code: true,
      fullName: true,
      fullNameAr: true,
      companyId: true,
      baseSalary: true,
      status: true,
    },
  });
}

/**
 * Looks an employee up for an actor that may work on several companies.
 *
 * The employee's own company decides whether the actor may act on them: a
 * company-scoped user reaches their own company (plus any `UserCompanyAccess`
 * companies), a group-level user (the general manager) reaches every employee.
 * Returns null when the employee does not exist or is out of the actor's reach.
 */
export async function findEmployeeForActor(
  actor: CompanyScopedActor,
  employeeId: string
) {
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId },
    select: {
      id: true,
      code: true,
      fullName: true,
      fullNameAr: true,
      companyId: true,
      baseSalary: true,
      status: true,
    },
  });
  if (!employee) return null;
  if (!canActOnEmployeeCompany(actor, employee.companyId)) return null;
  return employee;
}

/** 400 when the employee is not part of the company the request works on. */
export function employeeNotInCompanyResponse(): NextResponse {
  return NextResponse.json(
    { error: "الموظف غير مسجل في هذه الشركة", code: "EMPLOYEE_NOT_IN_COMPANY" },
    { status: 400 },
  );
}

/**
 * Fetches a record by id and refuses it when it belongs to another company.
 *
 * The lookup is passed in rather than the id, because the record may live in
 * a child table (a loan installment) whose company sits on the parent row.
 */
export async function scopedRecord<T extends { companyId: string }>(
  actor: CompanyScopedActor,
  label: string,
  findUnique: () => Promise<T | null>
): Promise<{ record: T } | { response: NextResponse }> {
  const record = await findUnique();

  if (!record) {
    return {
      response: NextResponse.json({ error: `${label} غير موجود` }, { status: 404 }),
    };
  }

  const denied = crossCompanyResponse(actor, record.companyId);
  if (denied) return { response: denied };

  return { record };
}
