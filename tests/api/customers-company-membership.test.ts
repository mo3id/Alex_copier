import { describe, it, expect, vi, beforeEach } from "vitest";

// Shared mutable state for ledger rows inside the mocked DB.
const state = vi.hoisted(() => ({ ledgers: [] as { companyId: string; balance: number }[] }));

const mocks = vi.hoisted(() => ({
  prisma: {
    customer: { update: vi.fn(), findUnique: vi.fn() },
    company: { findMany: vi.fn(), findUnique: vi.fn() },
    customerLedger: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
    $transaction: vi.fn(),
  },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { PUT } from "@/app/api/customers/[id]/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER" };

const jsonRequest = (body: object) =>
  new Request("http://localhost/api/customers/c1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("customer company membership editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    state.ledgers = [];
    mocks.prisma.customer.update.mockResolvedValue({ id: "c1" });
    mocks.prisma.customer.findUnique.mockResolvedValue({ id: "c1", ledgers: [] });
    mocks.prisma.customerLedger.create.mockResolvedValue({});
    mocks.prisma.customerLedger.deleteMany.mockResolvedValue({ count: 0 });
    mocks.prisma.customerLedger.findMany.mockImplementation(async () => state.ledgers.map((l) => ({ ...l })));
    // run the transaction callback against the same mocked delegates
    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => unknown) => cb(mocks.prisma));
  });

  it("adds new memberships and removes zero-balance ones, keeps others, no duplicates", async () => {
    state.ledgers = [
      { companyId: "company1", balance: 0 },
      { companyId: "company3", balance: 0 },
    ];
    mocks.prisma.company.findMany.mockResolvedValue([{ id: "company2" }, { id: "company3" }]);

    const res = await PUT(jsonRequest({ companyIds: ["company2", "company3", "company3"] }), { params: Promise.resolve({ id: "c1" }) });

    expect(res.status).toBe(200);
    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    // no duplicate inside a company: company3 passed twice -> create called only for company2
    expect(mocks.prisma.customerLedger.create).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.customerLedger.create).toHaveBeenCalledWith({ data: { customerId: "c1", companyId: "company2", balance: 0 } });
    // removing company1 (zero balance) with balance:0 guard
    expect(mocks.prisma.customerLedger.deleteMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.customerLedger.deleteMany).toHaveBeenCalledWith({ where: { customerId: "c1", companyId: "company1", balance: 0 } });
    // company3 kept
    expect(mocks.prisma.customerLedger.deleteMany).not.toHaveBeenCalledWith({ where: { customerId: "c1", companyId: "company3", balance: 0 } });
  });

  it("blocks removing a company when its balance is not zero (no financial loss)", async () => {
    state.ledgers = [
      { companyId: "company1", balance: 500 },
      { companyId: "company3", balance: 0 },
    ];
    mocks.prisma.company.findMany.mockResolvedValue([{ id: "company3" }]);

    const res = await PUT(jsonRequest({ companyIds: ["company3"] }), { params: Promise.resolve({ id: "c1" }) });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("COMPANY_BALANCE_NOT_ZERO");
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.prisma.customerLedger.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects unknown company ids", async () => {
    state.ledgers = [];
    mocks.prisma.company.findMany.mockResolvedValue([{ id: "company3" }]); // one missing
    const res = await PUT(jsonRequest({ companyIds: ["company3", "nope"] }), { params: Promise.resolve({ id: "c1" }) });
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.code).toBe("COMPANY_NOT_FOUND");
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects non-array companyIds", async () => {
    const res = await PUT(jsonRequest({ companyIds: "company3" }), { params: Promise.resolve({ id: "c1" }) });
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.code).toBe("INVALID_COMPANIES");
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not create a duplicate when customer already belongs to a company", async () => {
    state.ledgers = [{ companyId: "company3", balance: 123 }];
    mocks.prisma.company.findMany.mockResolvedValue([{ id: "company3" }]);
    const res = await PUT(jsonRequest({ companyIds: ["company3"] }), { params: Promise.resolve({ id: "c1" }) });
    expect(res.status).toBe(200);
    expect(mocks.prisma.customerLedger.create).not.toHaveBeenCalled();
    expect(mocks.prisma.customerLedger.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves membership untouched when companyIds is not sent", async () => {
    const res = await PUT(jsonRequest({ name: "خالد" }), { params: Promise.resolve({ id: "c1" }) });
    expect(res.status).toBe(200);
    expect(mocks.prisma.customer.update).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.prisma.customerLedger.create).not.toHaveBeenCalled();
    expect(mocks.prisma.customerLedger.deleteMany).not.toHaveBeenCalled();
  });
});
