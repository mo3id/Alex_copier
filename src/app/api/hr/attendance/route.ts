import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { Prisma } from "@/generated/prisma/client";
import {
  employeeNotInCompanyResponse,
  findEmployeeForActor,
} from "@/lib/services/hr/company-scope";
import { companyScopeFilter } from "@/lib/company-scope";
import { parseEgyptDateTimeLocal } from "@/lib/datetime";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}/;

/** Calendar day (YYYY-MM-DD) as a UTC-midnight key, independent of server timezone. */
function dayKey(dateStr: string): Date | null {
  const m = DAY_RE.exec(String(dateStr));
  if (!m) return null;
  const d = new Date(`${m[0]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Parses an ISO timestamp (with offset/Z) or Egypt wall-clock datetime-local string. */
function parseAttendanceInstant(raw: unknown): Date | null {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    return new Date(str);
  }
  return parseEgyptDateTimeLocal(str);
}

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrAttendance");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const { searchParams } = new URL(request.url);
    const dateStr = searchParams.get("date");
    const startDateStr = searchParams.get("startDate");
    const endDateStr = searchParams.get("endDate");
    const employeeId = searchParams.get("employeeId");
    const departmentId = searchParams.get("departmentId");

    const where: Prisma.DailyAttendanceRecordWhereInput = {};
    // Built up in one object: `where.Employee` is a relation filter union, so
    // spreading it into a new literal would widen it out of the generated type.
    const employeeFilter: Prisma.EmployeeWhereInput = {};
    const scopeCompanyId = companyScopeFilter(actor, searchParams.get("companyId"));
    if (scopeCompanyId) employeeFilter.companyId = scopeCompanyId;
    if (departmentId) employeeFilter.departmentId = departmentId;
    if (employeeFilter.companyId || departmentId) where.Employee = employeeFilter;
    if (employeeId) where.employeeId = employeeId;

    if (dateStr) {
      // The Africa/Cairo calendar day. It also contains the UTC-midnight key
      // manual records are stored under, so old and new rows both show up.
      const m = DAY_RE.exec(dateStr);
      if (!m) return NextResponse.json({ error: "تاريخ غير صالح", code: "INVALID_DATE" }, { status: 400 });
      const startOfDay = parseEgyptDateTimeLocal(`${m[0]}T00:00`);
      where.date = { gte: startOfDay, lt: new Date(startOfDay.getTime() + DAY_MS) };
    } else if (startDateStr && endDateStr) {
      where.date = {
        gte: new Date(startDateStr),
        lte: new Date(endDateStr),
      };
    }

    const records = await prisma.dailyAttendanceRecord.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: {
        Employee: {
          select: {
            id: true,
            code: true,
            fullName: true,
            fullNameAr: true,
            Department: { select: { id: true, name: true, nameAr: true } },
          },
        },
      },
    });

    return NextResponse.json(records);
  } catch (error) {
    console.error("GET /api/hr/attendance error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrAttendance", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const body = await request.json();
    const { employeeId, date: dateStr, firstIn, lastOut, status, notes } = body;

    if (!employeeId || !dateStr) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // A manual record is an override of the machine's own punch, so it needs a
    // written reason on the row: without it nobody can explain the day later.
    const manualReason = typeof notes === "string" ? notes.trim() : "";
    if (manualReason.length < 3) {
      return NextResponse.json(
        { error: "سبب التعديل اليدوي مطلوب (٣ حروف على الأقل)", code: "ATTENDANCE_REASON_REQUIRED" },
        { status: 400 },
      );
    }

    // The attendance record belongs to an employee — it must be an employee the
    // actor may act for.
    const employee = await findEmployeeForActor(actor, employeeId);
    if (!employee) return employeeNotInCompanyResponse();

    const date = dayKey(dateStr);
    if (!date) return NextResponse.json({ error: "تاريخ غير صالح", code: "INVALID_DATE" }, { status: 400 });
    const inAt = parseAttendanceInstant(firstIn);
    const outAt = parseAttendanceInstant(lastOut);
    if ((inAt && Number.isNaN(inAt.getTime())) || (outAt && Number.isNaN(outAt.getTime()))) {
      return NextResponse.json({ error: "وقت الحضور أو الانصراف غير صالح", code: "INVALID_TIME" }, { status: 400 });
    }
    if (inAt && outAt && outAt.getTime() < inAt.getTime()) {
      return NextResponse.json({ error: "وقت الانصراف قبل وقت الحضور", code: "OUT_BEFORE_IN" }, { status: 400 });
    }
    const workedMinutes = inAt && outAt ? Math.floor((outAt.getTime() - inAt.getTime()) / 60000) : undefined;

    const record = await prisma.dailyAttendanceRecord.upsert({
      where: { employeeId_date: { employeeId, date } },
      update: {
        firstIn: inAt ?? undefined,
        lastOut: outAt ?? undefined,
        ...(workedMinutes !== undefined ? { workedMinutes } : {}),
        status: status || "PRESENT",
        isManual: true,
        notes: notes || null,
      },
      create: {
        employeeId,
        date,
        firstIn: inAt,
        lastOut: outAt,
        workedMinutes: workedMinutes ?? 0,
        status: status || "PRESENT",
        isManual: true,
        notes: notes || null,
      },
      include: {
        Employee: {
          select: { id: true, code: true, fullName: true, fullNameAr: true },
        },
      },
    });

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/attendance error:", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
async function DELETE__raw(request: Request) {
  try {
    // Removing a record is its own permission: correcting yesterday's row must
    // not be handed to whoever may merely add today's.
    const actor = await requireAction("hrAttendance", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "ID_REQUIRED" }, { status: 400 });

    const record = await prisma.dailyAttendanceRecord.findUnique({
      where: { id },
      select: { id: true, employeeId: true },
    });
    if (!record) return NextResponse.json({ error: "السجل غير موجود", code: "NOT_FOUND" }, { status: 404 });

    // Same company rule as adding: the record belongs to an employee the actor
    // may act for.
    const employee = await findEmployeeForActor(actor, record.employeeId);
    if (!employee) return employeeNotInCompanyResponse();

    await prisma.dailyAttendanceRecord.delete({ where: { id } });
    return NextResponse.json({ message: "Deleted" });
  } catch (error) {
    console.error("DELETE /api/hr/attendance error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
export const DELETE = withApiErrors(DELETE__raw);
