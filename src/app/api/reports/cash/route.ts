import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { companyScopeFilter } from "@/lib/company-scope";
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
  const companyId = companyScopeFilter(user, searchParams.get("companyId"));
  const summary = await loadCashPosition(companyId);
  return NextResponse.json({ summary });
}

export const GET = withApiErrors(GET__raw);
