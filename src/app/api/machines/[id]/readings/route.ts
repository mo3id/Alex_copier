import { withApiErrors } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { meterReadingAmount } from "@/lib/meter-reading-amount";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

/**
 * The machine's counter log.
 *
 * A counter is the only thing on a copier that says how much it has printed,
 * so the log is the machine's own record — not a side effect of a service
 * test. Readings enter here with both counters, the date, and who entered
 * them, and a reading that goes backwards is refused unless the caller says
 * in as many words that the counter is starting over.
 */

const latestReading = (machineId: string) =>
  prisma.meterReading.findFirst({
    where: { machineId },
    orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }],
    select: { id: true, reading: true, colorReading: true, readingDate: true, isRestart: true },
  });

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAction("machines", "view");
    if (!user) {
      return NextResponse.json(
        { error: "لا تملك صلاحية عرض عدادات الماكينة. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
    const { id } = await params;
    const machine = await prisma.machine.findUnique({
      where: { id },
      select: { id: true, serialNumber: true, deliveryBlack: true, deliveryColor: true, companyId: true },
    });
    if (!machine) {
      return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 404 });
    }
    const foreignMachine = crossCompanyResponse(user as CompanyScopedActor, machine.companyId);
    if (foreignMachine) return foreignMachine;

    const readings = await prisma.meterReading.findMany({
      where: { machineId: id },
      orderBy: [{ readingDate: "desc" }, { createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        reading: true,
        colorReading: true,
        readingDate: true,
        source: true,
        notes: true,
        enteredById: true,
        isRestart: true,
        unitPrice: true,
        amount: true,
      },
    });
    // The difference belongs to the reading above it in the log: the newest
    // reading is measured against the one before it, and so on down the list.
    const withDifference = readings.map((reading, index) => {
      const previous = readings[index + 1];
      const difference = previous && !reading.isRestart ? reading.reading - previous.reading : null;
      return { ...reading, difference };
    });
    return NextResponse.json({ machine, readings: withDifference, current: withDifference[0] ?? null });
  } catch (error) {
    return NextResponse.json(
      { error: "تعذر تحميل عدادات الماكينة. أعد المحاولة.", code: "FETCH_FAILED" },
      { status: traceError("[machines:readings:GET]", error) },
    );
  }
}

function parseCounter(value: unknown, field: string): { value?: number | null; error?: string } {
  if (value === null || value === undefined || value === "") return { value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    return { error: `${field} يجب أن يكون رقمًا صحيحًا صفرًا أو أكبر` };
  }
  return { value: n };
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAction("machines", "edit");
    if (!actor) {
      return NextResponse.json(
        { error: "لا تملك صلاحية إدخال عدّاد للماكينة. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    const black = parseCounter(body.reading, "عداد الأسود");
    const color = parseCounter(body.colorReading, "عداد الألوان");
    if (black.error) return NextResponse.json({ error: black.error, code: "COUNTER_INVALID" }, { status: 400 });
    if (color.error) return NextResponse.json({ error: color.error, code: "COUNTER_INVALID" }, { status: 400 });
    if (black.value == null && color.value == null) {
      return NextResponse.json(
        { error: "اكتب قراءة الأسود أو الألوان على الأقل — قراءة من غير رقم مش قراءة", code: "COUNTER_REQUIRED" },
        { status: 400 },
      );
    }

    const machine = await prisma.machine.findUnique({
      where: { id },
      select: { id: true, serialNumber: true, currentOwnerId: true, companyId: true },
    });
    if (!machine) {
      return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 404 });
    }
    const foreignMachine = crossCompanyResponse(actor as CompanyScopedActor, machine.companyId);
    if (foreignMachine) return foreignMachine;


    // The accountant types the price of one copy for this reading. The amount is
    // the copies this reading covers times that price; it is stored with the
    // reading so a later price change never rewrites an old bill.
    const unitPriceRaw = body.unitPrice;
    const unitPrice =
      unitPriceRaw === null || unitPriceRaw === undefined || unitPriceRaw === ""
        ? null
        : Number(unitPriceRaw);
    if (unitPrice != null && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
      return NextResponse.json(
        { error: "سعر الوحدة لازم يكون رقم صفر أو أكبر", code: "UNIT_PRICE_INVALID" },
        { status: 400 },
      );
    }

    const isRestart = body.isRestart === true;
    const notes = typeof body.notes === "string" && body.notes.trim() !== "" ? body.notes.trim() : null;
    const readingDate = body.readingDate ? new Date(String(body.readingDate)) : new Date();
    if (Number.isNaN(readingDate.getTime())) {
      return NextResponse.json({ error: "تاريخ القراءة غير صالح", code: "READING_DATE_INVALID" }, { status: 400 });
    }

    const previous = await latestReading(id);

    // A counter that goes down is either a typo or a new counter. Only the
    // second one is allowed, and only when the caller says so and says why.
    if (!isRestart && previous && black.value != null && black.value < previous.reading) {
      return NextResponse.json(
        {
          error: `القراءة ${formatNumberAr(black.value)} أقل من آخر قراءة مسجلة ${formatNumberAr(previous.reading)}. لو الماكينة اتبدلت والعداد بدأ من جديد، استخدم «بدء عداد جديد» واكتب السبب.`,
          code: "COUNTER_LOWER_THAN_PREVIOUS",
          previous: { reading: previous.reading, readingDate: previous.readingDate },
        },
        { status: 409 },
      );
    }
    if (!isRestart && previous && previous.colorReading != null && color.value != null && color.value < previous.colorReading) {
      return NextResponse.json(
        {
          error: `عداد الألوان ${formatNumberAr(color.value)} أقل من آخر قراءة مسجلة ${formatNumberAr(previous.colorReading)}. لو العداد بدأ من جديد، استخدم «بدء عداد جديد» واكتب السبب.`,
          code: "COUNTER_LOWER_THAN_PREVIOUS",
          previous: { colorReading: previous.colorReading, readingDate: previous.readingDate },
        },
        { status: 409 },
      );
    }
    if (isRestart && !notes) {
      return NextResponse.json(
        { error: "«بدء عداد جديد» لازم يكون معاه سبب مكتوب — ليه العداد بدأ من الأول؟", code: "RESTART_REASON_REQUIRED" },
        { status: 400 },
      );
    }

    const blackReading = black.value ?? previous?.reading ?? 0;
    // Copies billed by this reading. A restart starts a new counter, so the
    // difference is measured from zero, never from the old counter.
    const { copies, amount } = meterReadingAmount({
      reading: blackReading,
      previousReading: previous?.reading ?? null,
      unitPrice,
      isRestart,
    });

    const created = await prisma.meterReading.create({
      data: {
        machineId: id,
        // A colour-only reading still needs the black column, which is not
        // nullable: the last known black counter is the honest value.
        reading: blackReading,
        colorReading: color.value,
        unitPrice,
        amount,
        readingDate,
        source: "MANUAL",
        notes,
        enteredById: actor.id,
        isRestart,
      },
    });

    return NextResponse.json(
      {
        reading: created,
        previous,
        difference: copies,
        amount,
        message: isRestart
          ? `تم تسجيل بدء عداد جديد للماكينة ${machine.serialNumber}`
          : `تم تسجيل العدّاد للماكينة ${machine.serialNumber}`,
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: "تعذر حفظ العدّاد. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" },
      { status: traceError("[machines:readings:POST]", error) },
    );
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
