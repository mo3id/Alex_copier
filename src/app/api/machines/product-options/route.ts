import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * The products a machine can be attached to.
 *
 * A machine belongs to a company through its product, which is what the
 * machines list filters on for a company-scoped user. The create/edit form needs
 * that link to exist from the moment the machine is created, so this endpoint
 * hands the form the machine-type products the caller may use.
 *
 * Deliberately its own route rather than `/api/products`: that one is guarded by
 * the products page, and a user who may record machines is not necessarily
 * allowed into the products screen.
 */
async function GET__raw() {
  try {
    const user = await requirePageAccess("machines");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized" },
        { status: authed ? 403 : 401 }
      );
    }

    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const products = await prisma.product.findMany({
      where: {
        productType: "MACHINE",
        isActive: true,
        ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      },
      select: { id: true, name: true, company: { select: { name: true } } },
      orderBy: { name: "asc" },
    });

    return NextResponse.json(products);
  } catch (error) {
    console.error("GET /api/machines/product-options failed", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
