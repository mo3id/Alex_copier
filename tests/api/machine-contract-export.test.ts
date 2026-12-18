import { beforeEach, describe, expect, it, vi } from "vitest";

const { machine, contract } = vi.hoisted(() => ({
  machine: { findMany: vi.fn(), count: vi.fn() },
  contract: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn(), groupBy: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { machine, contract } }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(), requireAction: vi.fn(),
  requirePageAccess: vi.fn(async () => ({ id: "viewer", companyId: "my-company", role: "COMPANY_MANAGER" })),
}));

import { GET as getMachines } from "@/app/api/machines/route";
import { GET as getContracts } from "@/app/api/contracts/route";

const request = (route: string, query: string) => new Request(`http://localhost/api/${route}?${query}`);

describe("export-only machine and contract pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    machine.findMany.mockResolvedValue([]);
    machine.count.mockResolvedValue(2351);
    contract.findMany.mockResolvedValue([]);
    contract.count.mockResolvedValue(1667);
    contract.aggregate.mockResolvedValue({ _sum: { value: 0 } });
    contract.groupBy.mockResolvedValue([]);
  });

  it("uses the machine filters and scope without retrieving notes or dashboard counts", async () => {
    const res = await getMachines(request("machines", "export=1&page=2&pageSize=4000&q=model-1&status=service"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], total: 2351, page: 2, pageSize: 1000 });
    const args = machine.findMany.mock.calls[0][0];
    expect(args.take).toBe(1000);
    expect(args.skip).toBe(1000);
    // The machine's own company is the scope; a row with no company is still
    // reachable through its product, a contract or the owner's ledger.
    expect(args.where.OR[0]).toEqual({ companyId: "my-company" });
    expect(args.where.OR[1].AND[0]).toEqual({ companyId: null });
    expect(JSON.stringify(args.where.OR[1])).toContain("product");
    expect(JSON.stringify(args.where)).toContain("model-1");
    expect(JSON.stringify(args.where)).toContain("UNDER_INSPECTION");
    expect(args.select).not.toHaveProperty("notes");
    expect(machine.count).toHaveBeenCalledTimes(1);
  });

  it("uses the contract filters and scope and projects only the machine count", async () => {
    const res = await getContracts(request("contracts", "export=1&pageSize=1000&q=CTR&status=NOT_STARTED"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], total: 1667, page: 1, pageSize: 1000 });
    const args = contract.findMany.mock.calls[0][0];
    expect(args.where.companyId).toBe("my-company");
    expect(JSON.stringify(args.where)).toContain("startDate");
    expect(JSON.stringify(args.where)).toContain("CTR");
    expect(args.select._count).toEqual({ select: { machines: true } });
    expect(args.select).not.toHaveProperty("machines");
    expect(contract.aggregate).not.toHaveBeenCalled();
  });

  it("keeps the existing 100-row bound on non-export requests", async () => {
    expect((await (await getMachines(request("machines", "pageSize=1000"))).json()).pageSize).toBe(100);
    expect((await (await getContracts(request("contracts", "pageSize=1000"))).json()).pageSize).toBe(100);
  });
});
