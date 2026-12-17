import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAnyPage } from "@/lib/auth-helpers";
import { buildEngineerStatement } from "@/lib/engineer-statement";
import { ownEngineerId } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAnyPage("engineers", "sales");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    // An engineer may read their own statement only; everyone else needs the
    // engineers/sales page. Without this, any engineer could read any other
    // engineer's earnings.
    if ((user as { role?: string }).role === "ENGINEER") {
      const mine = await ownEngineerId((user as { id?: string }).id);
      if (!mine || mine !== id) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }
    }

    // A reader who works inside one company sees the engineers of that company
    // only. The statement carries baseSalary, transportAllowance and
    // commissionRate, so an engineer of another company must not be reachable
    // here at all.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    // An engineer belongs to a company through their login account, their sales
    // or their settlements; any of the three puts them inside that company. No
    // scope at all (a group-level reader) keeps the plain lookup.
    const engineer = scopeCompanyId
      ? await prisma.engineer.findFirst({
          where: {
            id,
            OR: [
              { user: { companyId: scopeCompanyId } },
              { salesOrders: { some: { companyId: scopeCompanyId } } },
              { settlements: { some: { companyId: scopeCompanyId } } },
            ],
          },
          select: { id: true },
        })
      : await prisma.engineer.findUnique({ where: { id }, select: { id: true } });
    if (!engineer) {
      if (scopeCompanyId) {
        return NextResponse.json({ error: "هذا المهندس ليس ضمن شركتك", code: "FORBIDDEN" }, { status: 403 });
      }
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    const statement = await buildEngineerStatement(id);
    if (!statement) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });

    return NextResponse.json(statement);
  } catch {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
