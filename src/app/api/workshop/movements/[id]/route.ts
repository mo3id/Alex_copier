import { parseEgyptDateTimeLocal } from "@/lib/datetime";
import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { z } from "zod";
import {
  readDeleteReason,
  requireDeleteReason,
  runGuardedDelete,
  writeDeleteAudit,
} from "@/lib/guarded-delete";

const updateSchema = z.object({
  date: z.string().optional(),
  engineerId: z.string().optional().nullable(),
  engineerName: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  description: z.string().trim().min(1, "البيان مطلوب").optional(),
  requestedBy: z.string().optional().nullable(),
  movementType: z.enum(["SALE", "REPLACEMENT", "RETURN"]).optional(),
  performedById: z.string().optional().nullable(),
  performedByName: z.string().optional().nullable(),
});

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAction("workshop", "view");
    if (!user) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const movement = await prisma.workshopPartMovement.findFirst({
      where: { id, deletedAt: null },
      include: {
        engineer: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
        performedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
      },
    });

    if (!movement) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json(movement);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PATCH__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("workshop", "edit");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Validation failed", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const existing = await prisma.workshopPartMovement.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    const movement = await prisma.workshopPartMovement.update({
      where: { id },
      data: {
        ...parsed.data,
        // The form sends a local date-time string; Prisma needs a Date. Sending
        // the raw string made every edit fail (T22).
        ...(parsed.data.date ? { date: parseEgyptDateTimeLocal(parsed.data.date) } : {}),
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
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("workshop", "delete");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;

    // Deleting a movement removes it from the daily book and from the workshop
    // numbers, so the reason travels with it. The screen sends it in the body;
    // the query string still works for anything that already calls it that way.
    const body = await request.json().catch(() => ({}));
    const reasonCheck = requireDeleteReason(readDeleteReason(request, body));
    if (!reasonCheck.ok) return reasonCheck.response;
    const reason = reasonCheck.reason;

    const existing = await prisma.workshopPartMovement.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    await runGuardedDelete(prisma, async (tx) => {
      await tx.workshopPartMovement.update({
        where: { id },
        data: { deletedAt: new Date(), updatedById: actor.id },
      });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_WORKSHOP_MOVEMENT",
        entityType: "WorkshopPartMovement",
        entityId: id,
        reason,
        details: existing.receivedAt ? "الحركة كانت مؤكدة الاستلام في الورشة" : undefined,
      });
    });

    return NextResponse.json({ success: true, deleted: true });
  } catch (error) {
    console.error("Delete movement error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
