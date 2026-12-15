import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "SALES_EMPLOYEE" as string, companyId: "co1" as string | null }));
const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  salesOrder: { findUnique: vi.fn() },
  purchaseOrder: { findUnique: vi.fn() },
  warehouse: { findFirst: vi.fn() },
  customerPayment: { findFirst: vi.fn() },
  supplierPayment: { findFirst: vi.fn() },
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/permissions-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions-server")>();
  const { ROLE_PERMISSIONS } = await import("@/lib/permissions");
  return {
    ...actual,
    resolvePermissions: vi.fn(async ({ role }: { role?: string | null }) => ({
      roleKey: role as keyof typeof ROLE_PERMISSIONS,
      pages: new Set(ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS] ?? []),
      actions: new Map(),
    })),
  };
});

import { requireAnyPage } from "@/lib/auth-helpers";
import { GET } from "@/app/api/invoices/route";

const PAGES = ["finance", "sales", "purchases", "returns", "contracts"] as const;

const order = {
  id: "so1", companyId: "co1", orderType: "MACHINE_SALE", orderDate: new Date("2026-12-01T09:00:00Z"),
  createdAt: new Date("2026-12-01T09:00:00Z"), discount: 0, discountType: "AMOUNT", taxRate: 0, total: 100,
  paymentMethod: "CASH", paymentStatus: "PAID", paidAmount: 100, tradeInTotal: 0, notes: null,
  company: { name: "شركة", address: null, phone: null, taxNumber: null },
  customer: { name: "عميل", address: null, phone: null, taxNumber: null, remainingDebt: 0 },
  engineer: null, items: [], tradeInItems: [],
};
const purchaseOrder = {
  id: "po1", companyId: "co1", orderNumber: "PO-1", invoiceNumber: null,
  orderDate: new Date("2026-12-01T09:00:00Z"), createdAt: new Date("2026-12-01T09:00:00Z"),
  total: 500, paidAmount: 500, paymentMethod: "CASH", discount: 0, discountType: "AMOUNT",
  taxRate: 0, notes: null,
  company: { name: "شركة", address: null, phone: null, taxNumber: null },
  supplier: { name: "مورد", address: null, phone: null, taxNumber: null, remainingDebt: 0 },
  items: [{ quantity: 1, unitPrice: 500, product: { name: "ماكينة" } }],
};

const print = (type = "sale", id = "so1") => GET(new Request(`http://localhost/api/invoices?type=${type}&id=${id}&lang=ar`));

describe("the guard behind the invoice print document", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.role = "SALES_EMPLOYEE";
    state.companyId = "co1";
    db.user.findUnique.mockImplementation(async () => ({ id: "u1", isActive: true, role: state.role, roleId: null, companyId: state.companyId, companyAccess: [] }));
  });

  it("lets a sales employee print, because they own the sales and contracts pages", async () => {
    const user = await requireAnyPage(...PAGES);
    expect(user).not.toBeNull();
    expect(user?.companyId).toBe("co1");
  });

  it("still refuses a role that owns none of those pages", async () => {
    state.role = "ENGINEER";
    expect(await requireAnyPage(...PAGES)).toBeNull();
  });

  it("would refuse every sales employee if treasury were in the list", async () => {
    // Treasury is a page SALES_EMPLOYEE is blocked from, and requireAnyPage
    // refuses outright when any listed page is blocked for that role — which is
    // why the print guard must not name treasury.
    expect(await requireAnyPage(...PAGES, "treasury")).toBeNull();
  });

  it("prints a sales employee's own company order and refuses another company's", async () => {
    db.salesOrder.findUnique.mockImplementation(async ({ where }: { where: { companyId?: string } }) =>
      where.companyId === "co1" ? order : null,
    );
    db.warehouse.findFirst.mockResolvedValue({ name: "مخزن" });
    db.customerPayment.findFirst.mockResolvedValue(null);
    db.supplierPayment.findFirst.mockResolvedValue(null);

    const own = await print();
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toContain("text/html");
    expect(db.salesOrder.findUnique.mock.calls[0][0].where).toEqual({ id: "so1", companyId: "co1" });

    state.companyId = "co2";
    const other = await print();
    expect(other.status).toBe(404);
    expect(db.salesOrder.findUnique.mock.calls[1][0].where).toEqual({ id: "so1", companyId: "co2" });
  });

  it("refuses a purchase document to a sales employee, who has no purchases page", async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(purchaseOrder);
    const res = await print("purchase", "po1");
    expect(res.status).toBe(403);
    expect(db.purchaseOrder.findUnique).not.toHaveBeenCalled();
    expect(db.salesOrder.findUnique).not.toHaveBeenCalled();
  });

  it("lets the accountant print a purchase document through the finance page", async () => {
    state.role = "ACCOUNTANT";
    state.companyId = null;
    db.purchaseOrder.findUnique.mockResolvedValue(purchaseOrder);
    const res = await print("purchase", "po1");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("مورد");
  });

  it("rejects a document type it does not print, for someone who may print at all", async () => {
    state.role = "ACCOUNTANT";
    state.companyId = null;
    const res = await print("invoice", "x1");
    expect(res.status).toBe(400);
    expect(db.salesOrder.findUnique).not.toHaveBeenCalled();
    expect(db.purchaseOrder.findUnique).not.toHaveBeenCalled();
  });

  it("keeps the finance page working for the accountant", async () => {
    state.role = "ACCOUNTANT";
    state.companyId = null;
    expect(await requireAnyPage(...PAGES)).not.toBeNull();
  });
});
