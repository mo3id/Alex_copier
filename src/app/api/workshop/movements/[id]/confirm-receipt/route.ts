import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function POST__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("workshop", "edit");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const existing = await prisma.workshopPartMovement.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    const foreignMovement = crossCompanyResponse(actor as CompanyScopedActor, existing.companyId);
    if (foreignMovement) return foreignMovement;


    const movement = await prisma.workshopPartMovement.update({
      where: { id },
      data: {
        receivedById: actor.id,
        receivedByName: (actor as { name?: string }).name || null,
        receivedAt: new Date(),
        updatedById: actor.id,
      },
      include: {
        engineer: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
        performedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json(movement);
  } catch {
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
