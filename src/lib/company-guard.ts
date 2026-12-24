import { NextResponse } from "next/server";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Refuse a request that names another company, out loud.
 *
 * A company-scoped user asking for another company's id is either a mistake or
 * an attempt; either way the request must not land in the user's own company
 * silently. Every route that takes a company id from the query string or the
 * body answers this 403 with the same Arabic message, so the screen can show it
 * instead of a generic failure.
 */
export function crossCompanyResponse(
  actor: CompanyScopedActor,
  requested?: string | null,
): NextResponse | null {
  const wanted = (requested ?? "").trim();
  if (!wanted) return null;
  if (canActOnCompany(actor, wanted)) return null;
  return NextResponse.json(
    { error: "هذا السجل يخص شركة أخرى ولا تملك صلاحية عليها.", code: "CROSS_COMPANY" },
    { status: 403 },
  );
}

export const CROSS_COMPANY_IMPORT = true;
