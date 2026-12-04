import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { buildCustomerStatement } from "@/lib/customer-statement";

// Signed-in statement read for the in-app dialog. Unlike statement-token it has
// no side effects: it does not issue or revoke any shared link.
async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("customers", "share");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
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
    const statement = await buildCustomerStatement(id);
    if (!statement) {
      return NextResponse.json({ error: "العميل غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json(statement);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل كشف الحساب", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
