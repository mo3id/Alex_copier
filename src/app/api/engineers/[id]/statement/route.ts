import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAnyPage } from "@/lib/auth-helpers";
import { buildEngineerStatement } from "@/lib/engineer-statement";
import { ownEngineerId } from "@/lib/engineer-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAnyPage("engineers", "sales");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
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

    const engineer = await prisma.engineer.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!engineer) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });

    const statement = await buildEngineerStatement(id);
    if (!statement) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });

    return NextResponse.json(statement);
  } catch {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
