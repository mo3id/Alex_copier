import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { buildCustomerStatement } from "@/lib/customer-statement";
import { UNASSIGNED_PART_KEY } from "@/lib/statement-parts";

// Signed-in statement read for the in-app dialog. Unlike statement-token it has
// no side effects: it does not issue or revoke any shared link.
//
// `?companies=id1,id2` narrows the statement to those companies. Omitting it
// (or sending an empty value) is «كل الشركات». `__unassigned__` selects the
// movements that were saved without a company.
async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("customers", "share");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "ليس لديك صلاحية لهذا الإجراء." : "انتهت جلستك أو لم تسجل الدخول. سجل الدخول من جديد.", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: 403 }
      );
    }
    const { id } = await params;
    if ((actor as { role?: string }).role === "ENGINEER") {
      const mine = await ownEngineerId((actor as { id?: string }).id);
      const c = await prisma.customer.findUnique({ where: { id }, select: { engineerId: true } });
      if (!mine || c?.engineerId !== mine) {
        return NextResponse.json({ error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" }, { status: 403 });
      }
    }

    // A user who works inside one company cannot widen the statement past it,
    // whatever the selector asked for.
    const scopeCompanyId = companyScopeFilter(actor as CompanyScopedActor);
    const raw = new URL(request.url).searchParams.get("companies") ?? "";
    let companyIds = raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => (part === UNASSIGNED_PART_KEY ? null : part));
    if (scopeCompanyId) {
      companyIds = companyIds.length === 0 ? [scopeCompanyId] : companyIds.filter((cid) => cid === scopeCompanyId);
      if (companyIds.length === 0) {
        return NextResponse.json({ error: "هذا العميل ليس ضمن شركتك", code: "FORBIDDEN" }, { status: 403 });
      }
    }

    // The company filter above only narrows the rows. A customer from another
    // company still came back with its name, phone and opening balance, which is
    // the customer's identity. The customer itself has to be inside the reader's
    // company before anything is built.
    if (scopeCompanyId) {
      const inCompany = await prisma.customerLedger.findUnique({
        where: { customerId_companyId: { customerId: id, companyId: scopeCompanyId } },
        select: { customerId: true },
      });
      if (!inCompany) {
        return NextResponse.json({ error: "هذا العميل ليس ضمن شركتك", code: "FORBIDDEN" }, { status: 403 });
      }
    }

    // The statement is read in the language the user is browsing in, which the
    // provider keeps in a cookie so the server can see it.
    const store = await cookies();
    const locale = store.get("locale")?.value === "en" ? "en" : "ar";
    const statement = await buildCustomerStatement(id, { companyIds, locale });
    if (!statement) {
      return NextResponse.json({ error: "العميل غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json(statement);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل كشف الحساب", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
