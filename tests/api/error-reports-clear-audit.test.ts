import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Clearing the error inbox destroys the only copy of what broke, so it has to
 * leave a trace. Three real reports were wiped on 22/12 and the change log had
 * nothing to say about who did it or what went — the defect this locks down.
 */

const auth = { actor: { id: "u1", name: "أمير", role: "ACCOUNTANT", companyId: "c1" } as
  | { id: string; name?: string; role?: string; companyId?: string }
  | null,
  actionAllowed: true,
};

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => auth.actor,
  requirePageAccess: async () => auth.actor,
  requireAction: async () => (auth.actionAllowed ? auth.actor : null),
}));

const reports = [
  { id: "e1", code: "PrismaClientValidationError", kind: "FAULT", status: "NEW", path: "prisma.Machine.create", createdAt: new Date("2026-12-21T23:48:17Z") },
  { id: "e2", code: "PrismaClientValidationError", kind: "FAULT", status: "NEW", path: "prisma.Machine.create", createdAt: new Date("2026-12-21T23:48:18Z") },
  { id: "e3", code: "INVALID_DATE", kind: "REFUSAL", status: "NEW", path: "/api/sales", createdAt: new Date("2026-12-21T21:04:19Z") },
];
const auditRows: Array<{ data: Record<string, unknown> }> = [];
let deleteWhere: unknown = null;

const prismaMock = {
  errorReport: {
    findMany: async ({ where, take }: any) => {
      deleteWhere = where;
      return reports
        .filter((row) => (where.status ? row.status === where.status : true))
        .filter((row) => (where.kind ? row.kind === where.kind : true))
        .slice(0, take ?? 200);
    },
    deleteMany: async ({ where }: any) => {
      const kept = reports.filter((row) =>
        !(where.status ? row.status === where.status : true) || !(where.kind ? row.kind === where.kind : true),
      );
      const deleted = reports.length - kept.length;
      reports.length = 0;
      reports.push(...kept);
      return { count: deleted };
    },
  },
  auditLog: {
    create: async (args: { data: Record<string, unknown> }) => {
      auditRows.push(args);
      return args.data;
    },
  },
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { DELETE } = await import("@/app/api/error-reports/route");

const clear = (query = "") => DELETE(new Request(`http://localhost/api/error-reports${query}`, { method: "DELETE" }));

describe("clearing the error inbox is recorded", () => {
  beforeEach(() => {
    auditRows.length = 0;
    deleteWhere = null;
    reports.length = 0;
    reports.push(
      { id: "e1", code: "PrismaClientValidationError", kind: "FAULT", status: "NEW", path: "prisma.Machine.create", createdAt: new Date("2026-12-21T23:48:17Z") },
      { id: "e2", code: "PrismaClientValidationError", kind: "FAULT", status: "NEW", path: "prisma.Machine.create", createdAt: new Date("2026-12-21T23:48:18Z") },
      { id: "e3", code: "INVALID_DATE", kind: "REFUSAL", status: "NEW", path: "/api/sales", createdAt: new Date("2026-12-21T21:04:19Z") },
    );
    auth.actionAllowed = true;
  });

  it("writes one change-log row naming the reports it deleted", async () => {
    const res = await clear();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: 3 });
    expect(auditRows).toHaveLength(1);
    const row = auditRows[0].data;
    expect(row.entity).toBe("ErrorReport");
    expect(row.action).toBe("DELETE");
    const before = row.before as { deletedRecords: Array<{ code: string }>; deletedCount: number; reason: string };
    expect(before.deletedCount).toBe(3);
    expect(before.deletedRecords).toHaveLength(3);
    expect(before.deletedRecords.map((item) => item.code)).toContain("INVALID_DATE");
    // The reason is what the reader sees in the log, not a bare code.
    expect(before.reason).toContain("بلاغات الأخطاء");
  });

  it("records the filter it actually cleared by", async () => {
    await clear("?status=NEW&kind=FAULT");
    expect(deleteWhere).toMatchObject({ status: "NEW", kind: "FAULT" });
    const before = auditRows[0].data.before as { deletedCount: number };
    expect(before.deletedCount).toBe(2);
  });

  it("writes nothing when there was nothing to clear", async () => {
    reports.length = 0;
    const res = await clear();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: 0 });
    expect(auditRows).toHaveLength(0);
  });

  it("refuses the clear to a user without the permission, and records nothing", async () => {
    auth.actionAllowed = false;
    const res = await clear();
    expect(res.status).toBe(403);
    expect(auditRows).toHaveLength(0);
  });
});
