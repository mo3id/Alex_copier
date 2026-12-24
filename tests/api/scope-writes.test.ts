import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A record's company decides who may touch it — not the id in the URL.
 *
 * Every route here loads a record by its id and used to check only the page
 * permission: a user tied to one company could reach another company's
 * customer, supplier, expense category, investor, machine or warehouse by
 * holding its id. Each route now reads the record's `companyId` in the same
 * query and refuses with the cross-company 403 when it is someone else's.
 *
 * Two assertions per route: a company-bound user gets 403 on another company's
 * record, and is not refused on its own. Where the route's next step needs a
 * whole transaction (a treasury posting, a stock move), the second assertion is
 * that it was not refused as cross-company — the guard is what is under test
 * here, and those paths have their own tests.
 */

const mocks = vi.hoisted(() => {
  const db = {
    customer: { findUnique: vi.fn(), update: vi.fn() },
    supplier: { findUnique: vi.fn() },
    supplierPayment: { findMany: vi.fn() },
    customerPayment: { findUnique: vi.fn() },
    expenseCategory: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    expense: { findMany: vi.fn() },
    investor: { findUnique: vi.fn() },
    product: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    sparePartCompatibility: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    machine: { findUnique: vi.fn() },
    customerLocation: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    workshopPartMovement: { findFirst: vi.fn(), update: vi.fn() },
    company: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    db,
    requireAction: vi.fn(),
    requirePageAccess: vi.fn(),
    requireAnyPage: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(),
    issueStatementToken: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requirePageAccess: mocks.requirePageAccess,
  requireAnyPage: mocks.requireAnyPage,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
  auditEntryDeletion: vi.fn(),
}));
vi.mock("@/lib/statement-token", () => ({ issueStatementToken: mocks.issueStatementToken }));

import { POST as statementToken } from "@/app/api/customers/[id]/statement-token/route";
import { GET as supplierPaymentsGet, POST as supplierPaymentsPost } from "@/app/api/suppliers/[id]/payments/route";
import { PUT as customerPaymentPut } from "@/app/api/customers/[id]/payments/[paymentId]/route";
import { POST as investorProfitPost } from "@/app/api/investors/[id]/profits/route";
import { PUT as intercompanyPut } from "@/app/api/sales/intercompany/[id]/route";
import { PUT as categoryPut, DELETE as categoryDelete } from "@/app/api/expense-categories/[id]/route";
import { POST as customerLocationPost } from "@/app/api/customers/[id]/locations/route";
import { GET as compatibilityGet, PUT as compatibilityPut } from "@/app/api/products/[id]/compatibility/route";
import { POST as machineArchive } from "@/app/api/machines/[id]/archive/route";
import { POST as machineReadingPost } from "@/app/api/machines/[id]/readings/route";
import { PUT as branchPut } from "@/app/api/locations/[id]/route";
import { POST as confirmReceipt } from "@/app/api/workshop/movements/[id]/confirm-receipt/route";

type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const OWN = "company2";
const OTHER = "company1";

/** A user tied to one company: the case the guard exists for. */
const bound = { id: "u1", role: "COMPANY_MANAGER", companyId: OWN, companyAccessIds: [] };
/** The general manager: every company. */
const gm = { id: "u0", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] };

function call(handler: Handler, params: Record<string, string>, body?: unknown, method = "POST") {
  return handler(
    new Request("http://localhost/api/test", {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
}

/** 403 with the cross-company code — the refusal this suite is about. */
async function expectForeignRefusal(res: Response) {
  expect(res.status).toBe(403);
  const payload = await res.json();
  expect(payload.code).toBe("CROSS_COMPANY");
}

/** Not refused as another company's record. */
async function expectNotRefused(res: Response) {
  if (res.status === 403) {
    const payload = await res.json().catch(() => ({}));
    expect(payload.code).not.toBe("CROSS_COMPANY");
  }
  expect(res.status).not.toBe(403);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue(bound);
  mocks.requirePageAccess.mockResolvedValue(bound);
  mocks.requireAnyPage.mockResolvedValue(bound);
  mocks.requireAuth.mockResolvedValue(bound);
  mocks.issueStatementToken.mockReturnValue({
    statementToken: "tok-1",
    statementTokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
  });
  mocks.db.customer.update.mockResolvedValue({ id: "c1" });
  mocks.db.expenseCategory.update.mockResolvedValue({ id: "cat1", name: "x", company: { id: OWN, name: "شركة" } });
  mocks.db.expenseCategory.delete.mockResolvedValue({ id: "cat1" });
  mocks.db.expense.findMany.mockResolvedValue([]);
  mocks.db.customerLocation.create.mockResolvedValue({ id: "loc1" });
  mocks.db.customerLocation.update.mockResolvedValue({ id: "loc1" });
  mocks.db.sparePartCompatibility.findMany.mockResolvedValue([]);
  mocks.db.supplierPayment.findMany.mockResolvedValue([]);
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn({}));
});

describe("the customer statement link belongs to the customer's company", () => {
  it("refuses another company's customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", companyId: OTHER });
    await expectForeignRefusal(await call(statementToken as Handler, { id: "c1" }));
  });
  it("issues the link for its own customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", companyId: OWN });
    const res = await call(statementToken as Handler, { id: "c1" });
    expect(res.status).toBe(200);
    expect((await res.json()).token).toBe("tok-1");
  });
});

describe("supplier payments belong to the supplier's company", () => {
  it("refuses to read another company's payments", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: OTHER });
    await expectForeignRefusal(await call(supplierPaymentsGet as Handler, { id: "s1" }, undefined, "GET"));
  });
  it("reads its own supplier's payments", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: OWN });
    const res = await call(supplierPaymentsGet as Handler, { id: "s1" }, undefined, "GET");
    expect(res.status).toBe(200);
  });
  it("refuses to pay another company's supplier", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: OTHER });
    await expectForeignRefusal(
      await call(supplierPaymentsPost as Handler, { id: "s1" }, { amount: 100, companyId: OTHER }),
    );
  });
  it("refuses to book the payment into another company", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: OWN });
    await expectForeignRefusal(
      await call(supplierPaymentsPost as Handler, { id: "s1" }, { amount: 100, companyId: OTHER }),
    );
  });
  it("does not refuse a payment inside its own company", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: OWN });
    await expectNotRefused(
      await call(supplierPaymentsPost as Handler, { id: "s1" }, { amount: 100, companyId: OWN }),
    );
  });
});

describe("a customer payment belongs to the customer's company", () => {
  beforeEach(() => {
    mocks.db.customerPayment.findUnique.mockResolvedValue({
      id: "p1",
      customerId: "c1",
      companyId: OTHER,
      amount: 100,
      paymentDate: new Date(),
      notes: null,
    });
  });
  it("refuses to edit another company's payment", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OTHER });
    await expectForeignRefusal(
      await call(customerPaymentPut as Handler, { id: "c1", paymentId: "p1" }, { amount: 50 }, "PUT"),
    );
  });
  it("does not refuse a payment inside its own company", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", engineerId: null, companyId: OWN });
    await expectNotRefused(
      await call(customerPaymentPut as Handler, { id: "c1", paymentId: "p1" }, { amount: 50 }, "PUT"),
    );
  });
});

describe("investor profit belongs to the investor's company", () => {
  it("refuses another company's investor", async () => {
    mocks.db.investor.findUnique.mockResolvedValue({ id: "i1", name: "مستثمر", companyId: OTHER });
    await expectForeignRefusal(
      await call(investorProfitPost as Handler, { id: "i1" }, { amount: 500 }, "POST"),
    );
  });
  it("does not refuse its own investor", async () => {
    mocks.db.investor.findUnique.mockResolvedValue({ id: "i1", name: "مستثمر", companyId: OWN });
    await expectNotRefused(
      await call(investorProfitPost as Handler, { id: "i1" }, { amount: 500 }, "POST"),
    );
  });
});

describe("an intercompany order needs both companies", () => {
  const body = {
    fromCompanyId: OTHER,
    toCompanyId: "company3",
    customerId: "c1",
    orderType: "INTERCOMPANY",
    paymentMethod: "CASH",
    items: [{ productId: "p1", quantity: 1, internalPrice: 100, customerPrice: 150 }],
  };
  beforeEach(() => {
    mocks.db.company.findUnique.mockResolvedValue({ id: "any" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", remainingDebt: 0 });
    mocks.db.product.count.mockResolvedValue(1);
  });
  it("refuses a source company the user does not work in", async () => {
    await expectForeignRefusal(await call(intercompanyPut as Handler, { id: "so1" }, body, "PUT"));
  });
  it("is the general manager's move, not a company-bound user's", async () => {
    // An intercompany order always names two companies, and a user tied to one
    // company can never work in both — so the order belongs to the group-level
    // account. A company-bound user is refused even for its own company as the
    // source, because the destination is still someone else's.
    mocks.requireAction.mockResolvedValue(gm);
    await expectNotRefused(
      await call(intercompanyPut as Handler, { id: "so1" }, { ...body, fromCompanyId: OWN }, "PUT"),
    );
  });
});

describe("an expense category belongs to its company", () => {
  it("refuses to edit another company's category", async () => {
    mocks.db.expenseCategory.findUnique.mockResolvedValue({ id: "cat1", companyId: OTHER });
    await expectForeignRefusal(await call(categoryPut as Handler, { id: "cat1" }, { name: "بند" }, "PUT"));
  });
  it("edits its own category", async () => {
    mocks.db.expenseCategory.findUnique.mockResolvedValue({ id: "cat1", companyId: OWN });
    const res = await call(categoryPut as Handler, { id: "cat1" }, { name: "بند" }, "PUT");
    expect(res.status).toBe(200);
  });
  it("refuses to delete another company's category", async () => {
    mocks.db.expenseCategory.findUnique.mockResolvedValue({ id: "cat1", name: "بند", companyId: OTHER });
    await expectForeignRefusal(await call(categoryDelete as Handler, { id: "cat1" }, undefined, "DELETE"));
  });
  it("deletes its own category", async () => {
    mocks.db.expenseCategory.findUnique.mockResolvedValue({ id: "cat1", name: "بند", companyId: OWN });
    const res = await call(categoryDelete as Handler, { id: "cat1" }, undefined, "DELETE");
    expect(res.status).toBe(200);
  });
});

describe("a customer branch belongs to the customer's company", () => {
  it("refuses to add a branch to another company's customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", companyId: OTHER });
    await expectForeignRefusal(
      await call(customerLocationPost as Handler, { id: "c1" }, { name: "فرع" }, "POST"),
    );
  });
  it("adds a branch to its own customer", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", companyId: OWN });
    const res = await call(customerLocationPost as Handler, { id: "c1" }, { name: "فرع" }, "POST");
    expect(res.status).toBe(201);
  });
});

describe("a product's compatibility belongs to its company", () => {
  it("refuses to read another company's product", async () => {
    mocks.db.product.findUnique.mockResolvedValue({ id: "p1", companyId: OTHER });
    await expectForeignRefusal(await call(compatibilityGet as Handler, { id: "p1" }, undefined, "GET"));
  });
  it("reads its own product", async () => {
    mocks.db.product.findUnique.mockResolvedValue({ id: "p1", companyId: OWN });
    const res = await call(compatibilityGet as Handler, { id: "p1" }, undefined, "GET");
    expect(res.status).toBe(200);
  });
  it("refuses to write another company's product", async () => {
    mocks.db.product.findUnique.mockResolvedValue({ id: "p1", productType: "SPARE_PART", companyId: OTHER });
    await expectForeignRefusal(
      await call(compatibilityPut as Handler, { id: "p1" }, { machineModelIds: [] }, "PUT"),
    );
  });
  it("writes its own product", async () => {
    mocks.db.product.findUnique.mockResolvedValue({ id: "p1", productType: "SPARE_PART", companyId: OWN });
    mocks.db.sparePartCompatibility.deleteMany.mockResolvedValue({ count: 0 });
    await expectNotRefused(await call(compatibilityPut as Handler, { id: "p1" }, { machineModelIds: [] }, "PUT"));
  });
});

describe("a machine belongs to its company", () => {
  it("refuses to archive another company's machine", async () => {
    mocks.db.machine.findUnique.mockResolvedValue({ id: "m1", serialNumber: "S1", currentStatus: "ACTIVE", companyId: OTHER });
    await expectForeignRefusal(await call(machineArchive as Handler, { id: "m1" }, {}, "POST"));
  });
  it("does not refuse its own machine", async () => {
    mocks.db.machine.findUnique.mockResolvedValue({ id: "m1", serialNumber: "S1", currentStatus: "ACTIVE", companyId: OWN });
    await expectNotRefused(await call(machineArchive as Handler, { id: "m1" }, {}, "POST"));
  });
  it("refuses a reading on another company's machine", async () => {
    mocks.db.machine.findUnique.mockResolvedValue({ id: "m1", serialNumber: "S1", currentOwnerId: null, companyId: OTHER });
    await expectForeignRefusal(
      await call(machineReadingPost as Handler, { id: "m1" }, { reading: 10 }, "POST"),
    );
  });
  it("does not refuse a reading on its own machine", async () => {
    mocks.db.machine.findUnique.mockResolvedValue({ id: "m1", serialNumber: "S1", currentOwnerId: null, companyId: OWN });
    await expectNotRefused(await call(machineReadingPost as Handler, { id: "m1" }, { reading: 10 }, "POST"));
  });
});

describe("a branch edit follows the customer's company", () => {
  it("refuses another company's branch", async () => {
    mocks.db.customerLocation.findUnique.mockResolvedValue({
      id: "loc1",
      name: "فرع",
      customer: { companyId: OTHER },
    });
    await expectForeignRefusal(await call(branchPut as Handler, { id: "loc1" }, { name: "فرع 2" }, "PUT"));
  });
  it("edits its own branch", async () => {
    mocks.db.customerLocation.findUnique.mockResolvedValue({
      id: "loc1",
      name: "فرع",
      customer: { companyId: OWN },
    });
    const res = await call(branchPut as Handler, { id: "loc1" }, { name: "فرع 2" }, "PUT");
    expect(res.status).toBe(200);
  });
});

describe("a workshop movement belongs to its company", () => {
  it("refuses another company's movement", async () => {
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue({ id: "mv1", companyId: OTHER });
    await expectForeignRefusal(await call(confirmReceipt as Handler, { id: "mv1" }, {}, "POST"));
  });
  it("does not refuse its own movement", async () => {
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue({ id: "mv1", companyId: OWN });
    await expectNotRefused(await call(confirmReceipt as Handler, { id: "mv1" }, {}, "POST"));
  });
});

describe("the general manager is not narrowed", () => {
  it("reaches another company's record", async () => {
    mocks.requireAction.mockResolvedValue(gm);
    mocks.db.customer.findUnique.mockResolvedValue({ id: "c1", companyId: OTHER });
    const res = await call(statementToken as Handler, { id: "c1" });
    expect(res.status).toBe(200);
  });
});
