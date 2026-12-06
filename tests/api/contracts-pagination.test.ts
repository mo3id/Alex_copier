import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  contract: {
    findMany: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(async () => ({ id: "u1", role: "GENERAL_MANAGER" })),
  requirePageAccess: vi.fn(async () => ({ id: "u1", role: "GENERAL_MANAGER" })),
  requireAction: vi.fn(async () => ({ id: "u1", role: "GENERAL_MANAGER" })),
}));

import { GET } from "@/app/api/contracts/route";

const row = {
  id: "ct1",
  contractNumber: "CTR-2026-0001",
  customer: { id: "c1", name: "مؤمن" },
  machines: [],
  _count: { visits: 0 },
};

function call(query: string) {
  return GET(new Request(`http://localhost/api/contracts${query}`));
}

describe("contracts list — server-side paging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.contract.findMany.mockResolvedValue([row]);
    db.contract.count.mockResolvedValue(1667);
    db.contract.aggregate.mockResolvedValue({ _sum: { value: 2500 } });
  });

  it("keeps returning the whole array when no paging or filter is asked for", async () => {
    const res = await GET();
    const body = (await res.json()) as unknown;
    expect(Array.isArray(body)).toBe(true);
    const args = db.contract.findMany.mock.calls[0][0];
    expect(args.take).toBeUndefined();
    expect(args.skip).toBeUndefined();
    expect(args.include).toBeTruthy();
  });

  it("returns one page plus the totals when a page is asked for", async () => {
    const res = await call("?page=2&pageSize=10");
    const body = (await res.json()) as {
      items: unknown[];
      total: number;
      page: number;
      pageSize: number;
      stats: { total: number; totalValue: number };
    };
    expect(res.status).toBe(200);
    expect(body.page).toBe(2);
    expect(body.pageSize).toBe(10);
    expect(body.total).toBe(1667);
    expect(body.items).toHaveLength(1);
    expect(body.stats.totalValue).toBe(2500);
    const args = db.contract.findMany.mock.calls[0][0];
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    // Only the columns the table draws.
    expect(args.select.contractNumber).toBe(true);
    expect(args.include).toBeUndefined();
  });

  it("caps the page size", async () => {
    await call("?page=1&pageSize=5000");
    expect(db.contract.findMany.mock.calls[0][0].take).toBe(100);
  });

  it("treats a search as a filtered list even without a page", async () => {
    const res = await call("?q=مؤمن");
    const body = (await res.json()) as { items: unknown[]; total: number };
    expect(Array.isArray(body.items)).toBe(true);
    const args = db.contract.findMany.mock.calls[0][0];
    expect(args.take).toBe(25);
    const or = args.where.AND[0].OR;
    expect(JSON.stringify(or)).toContain("مؤمن");
  });

  it("turns the not-started filter into active-with-a-future-start-date", async () => {
    await call("?page=1&status=NOT_STARTED");
    const args = db.contract.findMany.mock.calls[0][0];
    expect(JSON.stringify(args.where.AND[0])).toContain('"status":"ACTIVE"');
    expect(JSON.stringify(args.where.AND[0])).toContain("startDate");
  });

  it("passes the quick filters through", async () => {
    await call("?page=1&filter=expired");
    expect(JSON.stringify(db.contract.findMany.mock.calls[0][0].where)).toContain("endDate");
  });
});
