import { NextResponse } from "next/server";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { requireAuth } from "@/lib/auth-helpers";
import { findPhoneOwners } from "@/lib/phone-duplicate-lookup";

/**
 * Who else already carries this phone number.
 *
 * The customer and supplier forms call this just before they save, and show the
 * owner's name in a confirmation the user can pass through. It is a warning,
 * never a rule: the route only reports, and the save path does not consult it.
 */
async function GET__raw(request: Request) {
  const user = await requireAuth();
  if (!user) return authFailure(user);

  const params = new URL(request.url).searchParams;
  const phone = (params.get("phone") ?? "").trim();
  const owners = await findPhoneOwners(phone, {
    excludeCustomerId: params.get("excludeCustomerId"),
    excludeSupplierId: params.get("excludeSupplierId"),
  });
  return NextResponse.json({ phone, owners });
}

export const GET = withApiErrors(GET__raw);
