import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * فلتر التاريخ بيوصل للسيرفر.
 *
 * The reports had a from/to pair that filtered the rows already in the browser:
 * changing the dates sent no request, so the filter could not be verified and a
 * report of "all periods" was really "whatever page was loaded".
 */
const mocks = vi.hoisted(() => ({ load: vi.fn(), requirePageAccess: vi.fn(), requireAuth: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: { machine: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/reports", () => ({
  loadExpiringWarranties: mocks.load,
  reportDateRange: (params: URLSearchParams) => {
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const day = (value: string) => new Date(`${value}T00:00:00+02:00`);
    const range: { from?: Date; to?: Date } = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) range.from = day(from);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) range.to = new Date(day(to).getTime() + 24 * 60 * 60 * 1000);
    return range;
  },
  reportResponse: async (load: () => Promise<unknown>) => {
    const rows = await load();
    return new Response(JSON.stringify({ rows }), { status: 200, headers: { "content-type": "application/json" } });
  },
}));

import { reportDateRange } from "@/lib/report-period";
import { GET } from "@/app/api/reports/warranties/route";

describe("the period a report is asked for", () => {
  it("anchors both ends to Cairo days", () => {
    const range = reportDateRange(new URLSearchParams("from=2026-12-01&to=2026-12-24"));
    // Cairo is UTC+2 in winter: midnight local is 22:00 the evening before.
    expect(range.from?.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(range.to?.toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });

  it("ignores anything that is not a date", () => {
    expect(reportDateRange(new URLSearchParams(""))).toEqual({});
    expect(reportDateRange(new URLSearchParams("from=كل&to=12/24/2026"))).toEqual({});
  });
});

describe("the warranties report", () => {
  beforeEach(() => {
    mocks.load.mockReset();
    mocks.load.mockResolvedValue([]);
  });

  it("sends the period to the query instead of filtering in the browser", async () => {
    const res = await GET(new Request("http://localhost/api/reports/warranties?from=2026-12-01&to=2026-12-24"));
    expect(res.status).toBe(200);
    const [, , window] = mocks.load.mock.calls[0];
    expect(window.from.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(window.to.toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });

  it("asks the same query with no period as before", async () => {
    await GET(new Request("http://localhost/api/reports/warranties"));
    const [, , window] = mocks.load.mock.calls[0];
    expect(window).toEqual({});
  });

  it("re-reads when the dates change, not only when the company does", () => {
    const view = readFileSync("src/components/reports/ReportView.tsx", "utf8");
    expect(view).toContain('if (from) params.set("from", from);');
    expect(view).toContain('if (to) params.set("to", to);');
    expect(view).toContain("}, [companyId, from, to]);");
  });
});
