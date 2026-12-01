import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { resolveTreasuryListScope } from "@/lib/company-scope";
import { loadCashPosition } from "@/lib/reports";

async function GET__raw(request: Request) {
  const user = await requirePageAccess("reports");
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
  const summary = await loadCashPosition(scope.companyIds, scope.includeShared);
  return NextResponse.json({ summary });
}

export const GET = withApiErrors(GET__raw);
