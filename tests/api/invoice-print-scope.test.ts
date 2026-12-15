import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  salesOrder: { findUnique: vi.fn() },
  warehouse: { findFirst: vi.fn() },
  customerPayment: { findFirst: vi.fn() },
}));
const auth = vi.hoisted(() => ({ user: { id: "u1", role: "ACCOUNTANT", companyId: null as string | null } }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(async () => auth.user),
  requirePageAccess: vi.fn(async () => auth.user),
  requireAnyPage: vi.fn(async () => auth.user),
  requireAction: vi.fn(async () => auth.user),
}));

import { GET } from "@/app/api/invoices/route";

const order = {
  id: "so1", companyId: "co1", orderType: "MACHINE_SALE", orderDate: new Date("2026-12-01T09:00:00Z"),
  createdAt: new Date("2026-12-01T09:00:00Z"), discount: 0, discountType: "AMOUNT", taxRate: 0, total: 100,
  paymentMethod: "CASH", paymentStatus: "PAID", paidAmount: 100, tradeInTotal: 0, notes: null,
  company: { name: "شركة", address: null, phone: null, taxNumber: null },
  customer: { name: "عميل", address: null, phone: null, taxNumber: null, remainingDebt: 0 },
  engineer: null, items: [], tradeInItems: [],
};

const call = () => GET(new Request("http://localhost/api/invoices?type=sale&id=so1&format=receipt80&lang=ar"));

describe("invoice print document scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.salesOrder.findUnique.mockResolvedValue(order);
    db.warehouse.findFirst.mockResolvedValue({ name: "مخزن" });
    db.customerPayment.findFirst.mockResolvedValue(null);
    auth.user = { id: "u1", role: "ACCOUNTANT", companyId: null };
  });

  it("prints a private html document for an allowed company", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.text()).toContain("عميل");
    expect(db.salesOrder.findUnique.mock.calls[0][0].where).toEqual({ id: "so1" });
  });

  it("looks the order up inside the reader's company", async () => {
    auth.user = { id: "u2", role: "COMPANY_MANAGER", companyId: "co2" };
    db.salesOrder.findUnique.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(404);
    expect(db.salesOrder.findUnique.mock.calls[0][0].where).toEqual({ id: "so1", companyId: "co2" });
  });
});
