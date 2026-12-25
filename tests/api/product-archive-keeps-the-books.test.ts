import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * D4: a product created with an opening quantity of 5 × 100 kept its 500
 * opening entry in the journal after it was archived — the row left the
 * catalogue and the books kept inventory nobody could sell. Archiving while
 * stock is on hand is now refused, with a message that says how to clear it.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    product: { update: vi.fn(), delete: vi.fn(async () => ({ id: "p1" })) },
    stockMovement: { deleteMany: vi.fn() },
    warehouseInventory: { deleteMany: vi.fn() },
    sparePartCompatibility: { deleteMany: vi.fn() },
    machineReplacement: { deleteMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      product: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
      warehouseInventory: { findMany: vi.fn(), deleteMany: vi.fn() },
      stockMovement: { deleteMany: vi.fn() },
      sparePartCompatibility: { deleteMany: vi.fn() },
      machineReplacement: { deleteMany: vi.fn() },
    },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    recordAudit: vi.fn(),
    claimAudit: vi.fn(),
    productUsage: vi.fn(),
    canViewCompanyReport: vi.fn(() => true),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({ requireAuth: mocks.requireAuth, requirePageAccess: vi.fn(), requireAction: mocks.requireAction }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  recordAudit: mocks.recordAudit,
  claimAudit: mocks.claimAudit,
}));
vi.mock("@/lib/company-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/company-scope")>();
  return { ...actual, canViewCompanyReport: mocks.canViewCompanyReport };
});
vi.mock("@/lib/record-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/record-usage")>();
  return { ...actual, productUsage: mocks.productUsage };
});

import { DELETE, PUT } from "@/app/api/products/[id]/route";

const params = { params: Promise.resolve({ id: "p1" }) };
const del = (body: unknown = { confirmName: "تيست صنف 25/12", reason: "تيست" }) =>
  new Request("http://localhost/api/products/p1", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const put = (body: unknown) =>
  new Request("http://localhost/api/products/p1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const product = {
  id: "p1",
  name: "تيست صنف 25/12",
  companyId: "company1",
  isActive: true,
  sku: null,
  description: null,
  minStock: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.product.findUnique.mockResolvedValue(product);
  mocks.prisma.warehouseInventory.findMany.mockResolvedValue([{ quantity: 5 }]);
  mocks.requireAction.mockResolvedValue({ id: "u1", name: "عمرو", role: "GENERAL_MANAGER", companyId: "company1" });
  mocks.requireAuth.mockResolvedValue({ id: "u1" });
  mocks.productUsage.mockResolvedValue({ live: 1, details: [{ key: "stock", label: "حركات مخزون", count: 1 }] });
});

describe("D4: archiving a product with stock on hand", () => {
  it("is refused, and says what to clear first", async () => {
    const res = await DELETE(del(), params);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("PRODUCT_HAS_STOCK");
    expect(body.error).toContain("5");
    expect(body.error).toContain("تسوية مخزون");
    expect(body.error).toContain("الأرصدة الافتتاحية");
    // Nothing was written: no archive, no delete.
    expect(mocks.prisma.product.update).not.toHaveBeenCalled();
    expect(mocks.prisma.product.delete).not.toHaveBeenCalled();
  });

  it("logs the refusal so the log never shows a delete that did not happen", async () => {
    await DELETE(del(), params);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entity: "Product", entityId: "p1", action: "DELETE_REFUSED" }),
    );
  });

  it("refuses the archive from the list's active/inactive toggle, and logs it", async () => {
    // The toggle is a PUT with isActive:false — the door the tester actually
    // used. Its refusal has to reach the change log like the delete one does.
    const res = await PUT(put({ isActive: false }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("PRODUCT_HAS_STOCK");
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entity: "Product", entityId: "p1", action: "DELETE_REFUSED" }),
    );
    expect(mocks.prisma.product.update).not.toHaveBeenCalled();
  });

  it("sends the reader to a place that exists in the product", async () => {
    const body = await (await DELETE(del(), params)).json();
    // «الأرصدة الافتتاحية» has no sidebar entry: it is the button on «دليل الحسابات».
    expect(body.error).toContain("دليل الحسابات");
    expect(body.error).toContain("الأرصدة الافتتاحية");
  });

  it("lets an archived product's leftover stock leave with it, and logs the quantity", async () => {
    // D16: the tester's 25 test units sat on archived products that no screen
    // showed and no route would clear. An archived product is out of the
    // catalogue, so its row is not sellable stock: the delete takes it and says
    // how much it took.
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, isActive: false });
    mocks.productUsage.mockResolvedValue({ live: 0, details: [] });
    const res = await DELETE(del(), params);
    expect(res.status).toBe(200);
    expect((await res.json()).archived).toBe(false);
    expect(mocks.tx.warehouseInventory.deleteMany).toHaveBeenCalledWith({ where: { productId: "p1" } });
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        entity: "Product",
        entityId: "p1",
        action: "DELETE",
        after: expect.objectContaining({ stockRemoved: 5 }),
      }),
    );
  });

  it("deletes an archived product whose only reference is its leftover stock row", async () => {
    // The tester's case: «مرتبط بسجلات (أرصدة مخزون: 1)، فهيتأرشف» — the stock row
    // being cleared was counted as the reason to keep it, so the delete answered
    // «archived» forever.
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, isActive: false });
    mocks.productUsage.mockResolvedValue({ live: 1, details: [{ key: "stock", label: "أرصدة مخزون", count: 1 }] });
    const res = await DELETE(del(), params);
    expect(res.status).toBe(200);
    expect((await res.json()).archived).toBe(false);
    expect(mocks.tx.product.delete).toHaveBeenCalledWith({ where: { id: "p1" } });
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "DELETE", after: expect.objectContaining({ stockRemoved: 5 }) }),
    );
  });

  it("logs the delete even when no stock went with the product", async () => {
    // 23:34: a real product with no stock row was deleted and left NO audit row:
    // claimAudit had switched the automatic one off and the explicit one only ran
    // when stock was removed. Nothing could be restored from the log.
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, isActive: true });
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([]);
    mocks.productUsage.mockResolvedValue({ live: 0, details: [] });
    const res = await DELETE(del(), params);
    expect(res.status).toBe(200);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        entity: "Product",
        entityId: "p1",
        action: "DELETE",
        before: expect.objectContaining({ name: "تيست صنف 25/12", companyId: "company1" }),
      }),
    );
  });

  it("refuses a permanent delete whose typed name does not match", async () => {
    // D20: the 23:34 delete was one click on the wrong row. The name has to be
    // typed, and the server checks it, not just the dialog.
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([]);
    mocks.productUsage.mockResolvedValue({ live: 0, details: [] });
    const res = await DELETE(del({ confirmName: "جركن تاني", reason: "تيست" }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("PRODUCT_DELETE_NAME_REQUIRED");
    expect(mocks.tx.product.delete).not.toHaveBeenCalled();
    expect(mocks.recordAudit).not.toHaveBeenCalled();
  });

  it("allows the archive once the stock is off the shelf", async () => {
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([{ quantity: 0 }]);
    mocks.productUsage.mockResolvedValue({ live: 1, details: [{ key: "sales", label: "فواتير بيع", count: 1 }] });
    const res = await DELETE(del(), params);
    expect(res.status).toBe(200);
    expect((await res.json()).archived).toBe(true);
    expect(mocks.tx.product.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { isActive: false } });
  });
});
