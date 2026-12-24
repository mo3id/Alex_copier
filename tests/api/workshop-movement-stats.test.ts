import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    workshopPartMovement: {
      count: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
  },
  actor: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({ requirePageAccess: mocks.actor, requireAuth: mocks.actor }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { GET } from "@/app/api/workshop/movements/route";

const list = (query = "") =>
  GET(new Request(`http://localhost/api/workshop/movements?${query}`));

/**
 * The four cards above the workshop table used to be counted in the page from
 * the first load's rows, so a filtered table of 3 rows still read «إجمالي
 * الحركات 4». The cards now come from the server, counted over the same filter
 * the list uses, and these tests hold that.
 */
describe("GET /api/workshop/movements stats", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ id: "u1", role: "ADMIN" });
    mocks.db.workshopPartMovement.findMany.mockResolvedValue([{ id: "m1" }, { id: "m2" }, { id: "m3" }]);
    // First count is the filtered total, second is the unreceived count.
    mocks.db.workshopPartMovement.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    mocks.db.workshopPartMovement.groupBy.mockResolvedValue([
      { movementType: "SALE", _count: { _all: 1 } },
      { movementType: "REPLACEMENT", _count: { _all: 1 } },
      { movementType: "RETURN", _count: { _all: 1 } },
    ]);
  });

  it("returns the counts of the filtered set, not of every movement", async () => {
    const res = await list("movementType=SALE");
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.pagination.total).toBe(3);
    expect(body.stats).toEqual({
      total: 3,
      sales: 1,
      replacements: 1,
      returns: 1,
      pendingReceipt: 1,
    });
  });

  it("counts the cards over the same where clause as the rows", async () => {
    await list("movementType=RETURN&engineerId=e1&dateFrom=2026-12-01&dateTo=2026-12-31&search=طقم");

    const listWhere = mocks.db.workshopPartMovement.findMany.mock.calls[0][0].where;
    const groupWhere = mocks.db.workshopPartMovement.groupBy.mock.calls[0][0].where;
    const totalWhere = mocks.db.workshopPartMovement.count.mock.calls[0][0].where;

    expect(groupWhere).toEqual(listWhere);
    expect(totalWhere).toEqual(listWhere);
    expect(listWhere.movementType).toBe("RETURN");
    expect(listWhere.engineerId).toBe("e1");
    expect(listWhere.deletedAt).toBeNull();
    expect(listWhere.date).toEqual({ gte: expect.any(String), lte: expect.any(String) });
  });

  it("reports nothing pending when the filter already asks for received rows", async () => {
    const res = await list("receiptStatus=received");
    const body = await res.json();
    expect(body.stats.pendingReceipt).toBe(0);
    // Only the total count ran; no second count asked for unreceived rows.
    expect(mocks.db.workshopPartMovement.count).toHaveBeenCalledTimes(1);
  });
});
