import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";

/**
 * Deleting one counter reading.
 *
 * A reading is the only record of what a machine printed, and the bills that
 * followed from it quote it, so the delete is deliberate: the caller has to hold
 * the machine-edit permission and to write a reason, and the reason is recorded
 * in the audit log before the row goes.
 *
 * The newest reading is the one a correction usually concerns, so the answer
 * says which reading is current afterwards — the machine screen shows it as the
 * «فراءة العدّاد الحالية» figure.
 */
async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string; readingId: string }> },
) {
  try {
    const actor = await requireAction("machines", "delete");
    if (!actor) {
      return NextResponse.json(
        { error: "لا تملك صلاحية حذف قراءة عدّاد. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }

    const { id, readingId } = await params;
    const body = (await request.json().catch(() => ({}))) as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3) {
      return NextResponse.json(
        { error: "سبب حذف القراءة مطلوب (٣ حروف على الأقل) — القراءة بتتسجل في سجل التدقيق.", code: "DELETE_REASON_REQUIRED" },
        { status: 400 },
      );
    }

    const reading = await prisma.meterReading.findFirst({
      where: { id: readingId, machineId: id },
      select: { id: true, reading: true, colorReading: true, readingDate: true, unitPrice: true, amount: true },
    });
    if (!reading) {
      return NextResponse.json({ error: "القراءة غير موجودة على الماكينة دي", code: "READING_NOT_FOUND" }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorName: (actor as { name?: string | null }).name ?? null,
          actorRole: (actor as { role?: string | null }).role ?? null,
          entity: "MeterReading",
          entityId: readingId,
          action: "DELETE",
          screen: "machines",
          before: {
            reading: reading.reading,
            colorReading: reading.colorReading,
            readingDate: reading.readingDate,
            unitPrice: reading.unitPrice,
            amount: reading.amount,
            machineId: id,
          },
          after: { reason },
        },
      });
      await tx.meterReading.delete({ where: { id: readingId } });
    });

    const current = await prisma.meterReading.findFirst({
      where: { machineId: id },
      orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }],
      select: { id: true, reading: true, colorReading: true, readingDate: true, unitPrice: true, amount: true },
    });

    return NextResponse.json({ deleted: true, current });
  } catch (error) {
    return NextResponse.json(
      { error: "تعذر حذف القراءة. لم يتم حذف أي بيانات.", code: "DELETE_FAILED" },
      { status: traceError("[machines:readings:DELETE]", error) },
    );
  }
}

export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
