import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

async function PATCH__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("companies");
  if (!user) return authFailure(await requireAuth());
  const actor = await requireAction("companies", "edit");
  if (!actor) {
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const existing = await prisma.account.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!existing) {
    return NextResponse.json({ error: "الحساب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const data: { name?: string; isActive?: boolean } = {};
  if (typeof body?.name === "string") {
    const name = body.name.trim();
    if (!name) {
      return NextResponse.json({ error: "اسم الحساب مطلوب.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    data.name = name;
  }
  if (typeof body?.isActive === "boolean") data.isActive = body.isActive;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "مفيش تغيير مطلوب.", code: "VALIDATION_FAILED" }, { status: 400 });
  }

  const account = await prisma.account.update({ where: { id }, data, select: { id: true, code: true, name: true, isActive: true } });
  return NextResponse.json({ account });
}

export const PATCH = withApiErrors(PATCH__raw);
