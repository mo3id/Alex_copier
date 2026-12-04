import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/payment-status", () => ({
  getEffectiveTotal: vi.fn(),
  recalculatePaymentStatus: vi.fn(async () => "PENDING"),
}));

import { undistributeCustomerPaymentFromOrders } from "@/lib/treasury";
import { recalculatePaymentStatus } from "@/lib/payment-status";

describe("undistributeCustomerPaymentFromOrders", () => {
  it("takes a reversed receipt back off the newest paid order first", async () => {
    const update = vi.fn();
    const tx = {
      salesOrder: {
        findMany: vi.fn(async () => [
          { id: "o2", paidAmount: 200 },
          { id: "o1", paidAmount: 500 },
        ]),
        update,
      },
    };
    const taken = await undistributeCustomerPaymentFromOrders(tx as never, "c1", "co1", 300);
    expect(taken).toBe(300);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[0][0]).toMatchObject({ where: { id: "o2" }, data: { paidAmount: { decrement: 200 } } });
    expect(update.mock.calls[1][0]).toMatchObject({ where: { id: "o1" }, data: { paidAmount: { decrement: 100 } } });
    expect(recalculatePaymentStatus).toHaveBeenCalledTimes(2);
  });

  it("invoice 900 + receipt 300 then reverse: order paidAmount returns to 0", async () => {
    const orders = [{ id: "o1", paidAmount: 300 }];
    const tx = {
      salesOrder: {
        findMany: vi.fn(async () => orders.filter((o) => o.paidAmount > 0)),
        update: vi.fn(async (a: { data: { paidAmount: { decrement: number } } }) => {
          orders[0].paidAmount -= a.data.paidAmount.decrement;
        }),
      },
    };
    await undistributeCustomerPaymentFromOrders(tx as never, "c1", "co1", 300);
    expect(orders[0].paidAmount).toBe(0);
  });
});
