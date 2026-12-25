import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

/**
 * The return preview must describe the save the button will perform. It does
 * that by calling the same `createSimpleReturns` the route calls, inside a
 * transaction that is rolled back — so the tests watch that the service is
 * called with the screen's body and the preview's own transaction, that the
 * transaction never commits, and that a return is described as pending: stock
 * and balances move when it is approved, not when it is recorded.
 */

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  auth: vi.fn(),
  transaction: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.action, requireAuth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("@/lib/returns-create", () => ({ createSimpleReturns: mocks.create }));

import { POST } from "@/app/api/returns/preview/route";

const tx = {
  customer: { findUnique: vi.fn(async () => ({ name: "مكتب النور", remainingDebt: 1000 })) },
  supplier: { findUnique: vi.fn(async () => ({ name: "مورد" })) },
  product: { findMany: vi.fn(async () => [{ id: "p1", name: "درام MP3055" }]) },
  warehouse: {
    findFirst: vi.fn(async () => ({ id: "w1", name: "مخزن القطاعي" })),
    findMany: vi.fn(async () => [{ id: "w2", name: "مخزن مصطفى رضوان" }]),
  },
  warehouseInventory: {
    findMany: vi.fn(async () => [
      { productId: "p1", warehouseId: "w1", quantity: 4 },
      { productId: "p1", warehouseId: "w2", quantity: 5 },
    ]),
  },
};

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/returns/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const body = {
  companyId: "company1",
  type: "SALE_RETURN",
  customerId: "cust1",
  salesOrderId: "so1",
  items: [{ productId: "p1", quantity: 2, unitPrice: 150, salesOrderItemId: "soi1" }],
};

describe("POST /api/returns/preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.action.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] });
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        return await fn(tx);
      } catch (error) {
        if ((error as Error).message === "PREVIEW_ROLLBACK") return undefined;
        throw error;
      }
    });
    mocks.create.mockImplementation(async () =>
      NextResponse.json(
        {
          id: "r1",
          returnNumber: "RET-2026-0001",
          items: [{ id: "r1", returnNumber: "RET-2026-0001", productId: "p1", quantity: 2, total: 300 }],
        },
        { status: 201 },
      ),
    );
  });

  it("calls the save's own creation with the preview transaction and rolls back", async () => {
    let aborted = false;
    let committed = false;
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        const result = await fn(tx);
        committed = true;
        return result;
      } catch (error) {
        aborted = true;
        throw error;
      }
    });

    const res = await post(body);
    expect(res.status).toBe(200);
    expect(aborted).toBe(true);
    expect(committed).toBe(false);

    const [sentBody, sentActor, runner] = mocks.create.mock.calls[0];
    expect(sentBody).toEqual(body);
    expect(sentActor).toMatchObject({ id: "u1" });
    // The runner the route hands over writes inside the preview's transaction.
    let ranInPreviewTx = false;
    await runner(async () => {
      ranInPreviewTx = true;
      return null;
    });
    expect(ranInPreviewTx).toBe(true);
  });

  it("describes the return, its stock and the customer balance, and says it is pending", async () => {
    const data = await post(body).then((res) => res.json());

    expect(data.kind).toBe("مرتجع بيع");
    expect(data.reference).toBe("RET-2026-0001");
    expect(data.party).toEqual({ label: "العميل", name: "مكتب النور" });
    expect(data.amounts).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "إجمالي المرتجع", value: 300, emphasis: true })]),
    );
    const stock = data.effects.find((line: { label: string }) => line.label.includes("درام MP3055"));
    expect(stock).toMatchObject({ before: 4, after: 6, note: "بيرجع للمخزن عند اعتماد المرتجع" });
    const debt = data.effects.find((line: { label: string }) => line.label.includes("رصيد العميل"));
    expect(debt).toMatchObject({ before: 1000, after: 700 });
    expect(data.warnings.join(" ")).toContain("بانتظار الاعتماد");
  });

  it("names the store the saved line really moves, and that store's own before value", async () => {
    // The return comes back to the store the invoice line shipped from — here a
    // branch holding 5 — not to the company's main store holding 4.
    mocks.create.mockImplementation(async () =>
      NextResponse.json(
        {
          id: "r1",
          returnNumber: "RET-2026-0001",
          items: [
            { id: "r1", returnNumber: "RET-2026-0001", productId: "p1", quantity: 1, total: 500, warehouseId: "w2" },
          ],
        },
        { status: 201 },
      ),
    );

    const data = await post(body).then((res) => res.json());
    const stock = data.effects.find((line: { label: string }) => line.label.includes("درام MP3055"));
    expect(stock.label).toBe("مخزون درام MP3055 في مخزن مصطفى رضوان");
    expect(stock.before).toBe(5);
    expect(stock.after).toBe(6);
    // The main store is not what the movement hits, so it is not the line.
    expect(data.effects.some((line: { label: string }) => line.label.includes("مخزن القطاعي"))).toBe(false);
  });

  it("passes the save's refusal through instead of inventing a preview", async () => {
    mocks.create.mockResolvedValue(
      NextResponse.json({ error: "الكمية المرتجعة (9) تتجاوز المتاح من هذه الفاتورة (2)", code: "EXCEEDS_SOLD_QUANTITY" }, { status: 400 }),
    );

    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("EXCEEDS_SOLD_QUANTITY");
  });
});

/**
 * مرتجع الشراء: البضاعة بتخرج، والمورد بيتخصم منه.
 *
 * The preview drew a purchase return as stock coming IN (1.00 ← 2.00) while
 * approving it took stock out (7 → 6), and it never mentioned the supplier's
 * balance at all although the approval relieved it (150 → 0). A preview that
 * contradicts the save is worse than no preview: it is a promise about money.
 */
describe("POST /api/returns/preview — purchase return", () => {
  const purchaseBody = {
    companyId: "company1",
    type: "PURCHASE_RETURN",
    supplierId: "sup1",
    purchaseOrderId: "po1",
    items: [{ productId: "p1", quantity: 1, unitPrice: 150, purchaseOrderItemId: "poi1" }],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.action.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null, companyAccessIds: [] });
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        return await fn(tx);
      } catch (error) {
        if ((error as Error).message === "PREVIEW_ROLLBACK") return undefined;
        throw error;
      }
    });
    // The supplier's payable is NOT on his card and NOT on the ledger row, which
    // only carries the opening balance: it comes from his statement. A supplier
    // at 150 because of a received invoice and an empty ledger row is exactly
    // the case that read 0 in the preview while the app showed 150.
    tx.supplier.findUnique = vi.fn(async () => ({ id: "sup1", name: "مورد الحبر", companyId: "company1" }));
    Object.assign(tx, {
      purchaseOrder: {
        findMany: vi.fn(async () => [
          {
            id: "po1",
            supplierId: "sup1",
            companyId: "company1",
            status: "RECEIVED",
            total: 150,
            orderDate: new Date("2026-12-25T09:00:00Z"),
            createdAt: new Date("2026-12-25T09:00:00Z"),
            paymentMethod: "CREDIT",
            paidAmount: 0,
          },
        ]),
      },
      returnTransaction: { findMany: vi.fn(async () => []), aggregate: vi.fn(async () => ({ _sum: { total: 0 } })) },
      supplierLedger: { findMany: vi.fn(async () => []) },
      supplierPayment: { findMany: vi.fn(async () => []) },
      treasuryTransaction: { findMany: vi.fn(async () => []) },
    });
    tx.warehouseInventory.findMany = vi.fn(async () => [{ productId: "p1", warehouseId: "w1", quantity: 7 }]);
    mocks.create.mockImplementation(async () =>
      NextResponse.json(
        {
          id: "r2",
          returnNumber: "PRET-2026-0001",
          items: [{ id: "r2", returnNumber: "PRET-2026-0001", productId: "p1", quantity: 1, total: 150, warehouseId: "w1" }],
        },
        { status: 201 },
      ),
    );
  });

  it("takes the stock out, exactly as approving the return does", async () => {
    const data = await post(purchaseBody).then((res) => res.json());
    expect(data.kind).toBe("مرتجع شراء");
    const stock = data.effects.find((line: { label: string }) => line.label.includes("درام MP3055"));
    expect(stock).toMatchObject({ before: 7, after: 6 });
    expect(stock.note).toContain("بيخرج من المخزن");
  });

  it("shows the supplier's real payable, not the empty ledger row, coming down by the return", async () => {
    const data = await post(purchaseBody).then((res) => res.json());
    const supplier = data.effects.find((line: { label: string }) => line.label.includes("رصيد المورد"));
    // 150 owed from the received invoice → 0 after the return of its value.
    expect(supplier).toMatchObject({ before: 150, after: 0 });
  });

  it("reads the payable from the statement, the same source the supplier screen shows", async () => {
    const fs = await import("node:fs");
    const preview = fs.readFileSync("src/app/api/returns/preview/route.ts", "utf8");
    // The ledger row alone is the opening balance: reading it gave 0 for a
    // supplier already at 150.
    expect(preview).toContain("buildSupplierStatement(");
    expect(preview).toContain("supplierBefore = money(statement.balance);");
    expect(preview).not.toContain("ledgers?.[0]?.balance");
  });

  it("keeps the same direction as the approval, so the two cannot drift apart", async () => {
    const fs = await import("node:fs");
    const approve = fs.readFileSync("src/app/api/returns/[id]/route.ts", "utf8");
    const preview = fs.readFileSync("src/app/api/returns/preview/route.ts", "utf8");
    // The approval removes the quantity from the shelf for a purchase return...
    expect(approve).toContain("movementType: \"PURCHASE_RETURN_OUT\"");
    expect(approve).toContain("data: { quantity: available - existing.quantity }");
    // ...and the preview must show a decrease for that same type.
    expect(preview).toContain('const stockSign = type === "PURCHASE_RETURN" ? -1 : 1;');
    expect(preview).toContain("after: before + stockSign * quantity");
  });
});
