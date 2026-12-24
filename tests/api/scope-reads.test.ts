import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A read is scoped by the record's company too.
 *
 * The list routes were narrowed by the company scope; these four read one
 * record by its id and used to check only the page permission, so a user tied
 * to one company could read another company's warehouse stock, or the copier
 * tests of another company's customer, by holding the id.
 */

const mocks = vi.hoisted(() => {
  const db = {
    warehouse: { findUnique: vi.fn() },
    warehouseInventory: { findMany: vi.fn() },
    stockMovement: { findMany: vi.fn(), count: vi.fn() },
    customer: { findUnique: vi.fn() },
    copierTest: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  };
  return {
    db,
    requirePageAccess: vi.fn(),
    requireAnyPage: vi.fn(),
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    syncMachineMeterFromTest: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAnyPage: mocks.requireAnyPage,
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/copier-test-meter", () => ({
  syncMachineMeterFromTest: mocks.syncMachineMeterFromTest,
  deleteMachineMeterForTest: vi.fn(),
}));

import { GET as warehouseInventory } from "@/app/api/warehouses/[id]/inventory/route";
import { GET as customerTests } from "@/app/api/customers/[id]/tests/route";
import { GET as latestTest } from "@/app/api/customers/[id]/tests/latest/route";
import { GET as testById } from "@/app/api/tests/[id]/route";

type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const OWN = "company2";
const OTHER = "company1";
const bound = { id: "u1", role: "COMPANY_MANAGER", companyId: OWN, companyAccessIds: [] };

const get = (handler: Handler, params: Record<string, string>) =>
  handler(new Request("http://localhost/api/test", { method: "GET" }), { params: Promise.resolve(params) });

async function expectForeignRefusal(res: Response) {
  expect(res.status).toBe(403);
  expect((await res.json()).code).toBe("CROSS_COMPANY");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePageAccess.mockResolvedValue(bound);
  mocks.requireAnyPage.mockResolvedValue(bound);
  mocks.requireAction.mockResolvedValue(bound);
  mocks.requireAuth.mockResolvedValue(bound);
  mocks.db.warehouseInventory.findMany.mockResolvedValue([]);
  mocks.db.stockMovement.findMany.mockResolvedValue([]);
  mocks.db.stockMovement.count.mockResolvedValue(0);
  mocks.db.copierTest.findMany.mockResolvedValue([]);
  mocks.db.copierTest.findFirst.mockResolvedValue({ id: "t1", testDate: new Date(), createdAt: new Date() });
  mocks.syncMachineMeterFromTest.mockResolvedValue(undefined);
});

describe("a warehouse's stock belongs to its company", () => {
  it("refuses another company's warehouse", async () => {
    mocks.db.warehouse.findUnique.mockResolvedValue({ id: "w1", name: "مخزن", companyId: OTHER });
    await expectForeignRefusal(await get(warehouseInventory as Handler, { id: "w1" }));
  });
  it("reads its own warehouse", async () => {
    mocks.db.warehouse.findUnique.mockResolvedValue({ id: "w1", name: "مخزن", companyId: OWN });
    expect((await get(warehouseInventory as Handler, { id: "w1" })).status).toBe(200);
  });
});

describe("a customer's tests belong to the customer's company", () => {
  it("refuses another company's customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OTHER });
    await expectForeignRefusal(await get(customerTests as Handler, { id: "c1" }));
  });
  it("reads its own customer's tests", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OWN });
    expect((await get(customerTests as Handler, { id: "c1" })).status).toBe(200);
  });
  it("refuses the latest test of another company's customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OTHER });
    await expectForeignRefusal(await get(latestTest as Handler, { id: "c1" }));
  });
  it("reads the latest test of its own customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OWN });
    expect((await get(latestTest as Handler, { id: "c1" })).status).toBe(200);
  });
});

describe("a test read by its own id", () => {
  it("refuses a test of another company's customer", async () => {
    mocks.db.copierTest.findUnique.mockResolvedValue({
      id: "t1",
      machineId: "m1",
      customerId: "c1",
      customer: { id: "c1", name: "عميل", companyId: OTHER },
    });
    await expectForeignRefusal(await get(testById as Handler, { id: "t1" }));
  });
  it("reads a test of its own customer", async () => {
    mocks.db.copierTest.findUnique.mockResolvedValue({
      id: "t1",
      machineId: "m1",
      customerId: "c1",
      customer: { id: "c1", name: "عميل", companyId: OWN },
    });
    expect((await get(testById as Handler, { id: "t1" })).status).toBe(200);
  });
});
