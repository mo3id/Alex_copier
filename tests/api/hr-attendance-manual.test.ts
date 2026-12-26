import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  findEmployeeForActor: vi.fn(),
  attendanceFindMany: vi.fn(),
  attendanceUpsert: vi.fn(),
  employeeFindUnique: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/services/hr/company-scope", () => ({
  findEmployeeForActor: mocks.findEmployeeForActor,
  employeeNotInCompanyResponse: () => new Response(JSON.stringify({ error: "Not in company" }), { status: 403 }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    dailyAttendanceRecord: {
      findMany: mocks.attendanceFindMany,
      upsert: mocks.attendanceUpsert,
    },
    // The shift is read to compute the delay; no shift here, so no minutes.
    employee: { findUnique: mocks.employeeFindUnique },
  },
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  // The shared guard answer: the tests care about the status and the code.
  authFailure: (authed: unknown) =>
    Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));

import { GET, POST } from "@/app/api/hr/attendance/route";

describe("manual attendance Cairo-day and workedMinutes (Task 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null });
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null });
    mocks.findEmployeeForActor.mockResolvedValue({ id: "e1", companyId: "c1" });
    mocks.attendanceFindMany.mockResolvedValue([]);
    mocks.attendanceUpsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => create);
  });

  it("queries the Africa/Cairo day window around midnight in GET", async () => {
    // Winter in Cairo is UTC+2: 2026-12-04 00:00 Cairo = 2026-12-03T22:00:00Z
    const res = await GET(new Request("http://localhost/api/hr/attendance?date=2026-12-04"));
    expect(res.status).toBe(200);
    const where = mocks.attendanceFindMany.mock.calls[0][0].where;
    expect(where.date.gte.toISOString()).toBe("2026-12-03T22:00:00.000Z");
    expect(where.date.lt.toISOString()).toBe("2026-12-04T22:00:00.000Z");
  });

  it("refuses a manual attendance override with no written reason", async () => {
    const res = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        firstIn: "2026-12-04T09:00",
        lastOut: "2026-12-04T17:30",
      }),
    }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("ATTENDANCE_REASON_REQUIRED");
    expect(mocks.attendanceUpsert).not.toHaveBeenCalled();
  });

  it("computes workedMinutes without NaN and handles Egypt local times across midnight", async () => {
    const res = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        notes: "البصمة ما اشتغلتش",
        firstIn: "2026-12-04T09:00",
        lastOut: "2026-12-04T17:30",
      }),
    }));
    expect(res.status).toBe(201);
    const call = mocks.attendanceUpsert.mock.calls[0][0];
    expect(call.create.date.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(call.create.workedMinutes).toBe(510);
    expect(Number.isNaN(call.create.workedMinutes)).toBe(false);
  });

  it("defaults workedMinutes to 0 (never NaN) when check-out or both times are missing", async () => {
    const missingOut = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        notes: "البصمة ما اشتغلتش",
        firstIn: "2026-12-04T09:00",
      }),
    }));
    expect(missingOut.status).toBe(201);
    expect(mocks.attendanceUpsert.mock.calls[0][0].create.workedMinutes).toBe(0);
    expect(mocks.attendanceUpsert.mock.calls[0][0].update.workedMinutes).toBeUndefined();

    const missingBoth = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        notes: "البصمة ما اشتغلتش",
        status: "ABSENT",
      }),
    }));
    expect(missingBoth.status).toBe(201);
    expect(mocks.attendanceUpsert.mock.calls[1][0].create.workedMinutes).toBe(0);
  });

  it("records no hours for an «غائب» day even when the form still sent 09:00–17:00", async () => {
    // D54: the manual form kept its default times when the status became
    // «غائب», so the row printed as absent and 8.0 hours on the same line.
    const res = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        notes: "غياب بدون إشعار",
        status: "ABSENT",
        firstIn: "2026-12-04T09:00",
        lastOut: "2026-12-04T17:00",
      }),
    }));
    expect(res.status).toBe(201);
    const call = mocks.attendanceUpsert.mock.calls[0][0];
    expect(call.create.status).toBe("ABSENT");
    expect(call.create.firstIn).toBeNull();
    expect(call.create.lastOut).toBeNull();
    expect(call.create.workedMinutes).toBe(0);
    expect(call.create.lateMinutes).toBe(0);
    // An existing row that carried hours is cleared, not left behind.
    expect(call.update.firstIn).toBeNull();
    expect(call.update.lastOut).toBeNull();
    expect(call.update.workedMinutes).toBe(0);
  });

  it("rejects check-out before check-in with OUT_BEFORE_IN", async () => {
    const res = await POST(new Request("http://localhost/api/hr/attendance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "e1",
        date: "2026-12-04",
        notes: "البصمة ما اشتغلتش",
        firstIn: "2026-12-04T17:00",
        lastOut: "2026-12-04T09:00",
      }),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "OUT_BEFORE_IN" });
  });
});
