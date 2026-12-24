import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { crossCompanyResponse } from "@/lib/company-guard";

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("warehouses");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const params = new URL(request?.url ?? "http://localhost/api/warehouses").searchParams;
    const includeInactive = params.get("includeInactive") === "true";
    const archivedOnly = params.get("archived") === "true";
    const requestedCompanyId = params.get("companyId");
    const scopedCompanyId = companyScopeFilter(user as CompanyScopedActor, requestedCompanyId);
    const warehouses = await prisma.warehouse.findMany({
      where: {
        ...(scopedCompanyId ? { companyId: scopedCompanyId } : {}),
        ...(archivedOnly ? { isActive: false } : includeInactive ? {} : { isActive: true }),
        // A warehouse of an archived company went with it. It stayed in the
        // list next to the live ones, so the screen showed boxes that belong
        // to a company nobody can trade in any more.
        company: { archivedAt: null },
      },
      include: {
        company: true,
        _count: { select: { inventory: true } },
      },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(warehouses);
  } catch (error) {
    console.error("[warehouses] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("inventory", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";    // The company this record belongs to is named by the client; refuse a
    // company this user may not act on before anything else is validated.
    const denied = crossCompanyResponse(actor, typeof body.companyId === "string" ? body.companyId : null);
    if (denied) return denied;


    if (!name) {
      return NextResponse.json(
        { error: "اسم المستودع مطلوب", code: "NAME_REQUIRED" },
        { status: 400 },
      );
    }

    const companyId = typeof body.companyId === "string" ? body.companyId : "";

    if (!companyId) {
      return NextResponse.json(
        { error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" },
        { status: 400 },
      );
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json(
        { error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" },
        { status: 400 },
      );
    }

    // "Main" is per company, not per row: marking a second warehouse main used
    // to leave two of them main in the same company, and every screen that
    // picks "the main warehouse" then picked one at random.
    const isMain = body.isMain === true;
    const warehouse = await auditTransaction(async (tx) => {
      if (isMain) {
        await tx.warehouse.updateMany({
          where: { companyId, isMain: true },
          data: { isMain: false },
        });
      }
      return tx.warehouse.create({
        data: { name, companyId, isMain },
        include: { company: true },
      });
    });

    return NextResponse.json(warehouse, { status: 201 });
  } catch (error) {
    console.error("[warehouses] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
