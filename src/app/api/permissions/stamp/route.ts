import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { getPermissionStamp } from "@/lib/permissions-server";

/**
 * A fingerprint of the RBAC state, used by open browsers to notice that the
 * permissions matrix changed and refetch their own permissions.
 *
 * Deliberately does not resolve the user's permission set — that would be three
 * queries every poll. This is two: the auth check the app already does, and one
 * small read of the Role table.
 */
async function GET__raw() {
  try {
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const stamp = await getPermissionStamp();
    return NextResponse.json(
      { stamp },
      { headers: { "Cache-Control": "no-store", "X-Permissions-Stamp": stamp } }
    );
  } catch (error) {
    console.error("GET /api/permissions/stamp failed", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
