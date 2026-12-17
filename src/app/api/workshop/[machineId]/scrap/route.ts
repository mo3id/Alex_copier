import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ machineId: string }> }
) {
  try {
    const actor = await requireAction("workshop", "scrap");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    const { machineId } = await params;

    const machine = await prisma.machine.findUnique({
      where: { id: machineId },
      select: { id: true, currentStatus: true },
    });
    if (!machine) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (machine.currentStatus === "SCRAPPED") {
      return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 400 });
    }

    const body = await request.json();
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const approvedBy = typeof body.approvedBy === "string" ? body.approvedBy.trim() : actor.name || "";
    const scrapValue = body.scrapValue === null || body.scrapValue === undefined || body.scrapValue === ""
      ? null
      : Number(body.scrapValue);

    if (!reason) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    if (scrapValue !== null && !Number.isFinite(scrapValue)) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const orderNumber = `SCRAP-${Date.now()}`;

    const scrapOrder = await prisma.scrapOrder.create({
      data: { orderNumber, machineId, reason, approvedBy, scrapValue },
      include: { machine: true },
    });

    await prisma.machine.update({
      where: { id: machineId },
      data: { currentStatus: "SCRAPPED" },
    });

    return NextResponse.json(scrapOrder, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
