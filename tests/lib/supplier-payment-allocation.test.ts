import { describe, expect, it } from "vitest";
import { allocationFor, paymentStatusAfter, pickOldestOpenOrder } from "@/lib/supplier-payment-allocation";

const orders = [
  { id: "po-1", total: 1000, paidAmount: 0 },
  { id: "po-2", total: 500, paidAmount: 100 },
];

describe("supplier payment allocation", () => {
  it("picks the oldest order that is still short of its total", () => {
    expect(pickOldestOpenOrder(orders)?.id).toBe("po-1");
    expect(pickOldestOpenOrder([{ id: "settled", total: 500, paidAmount: 500 }, ...orders])?.id).toBe("po-1");
    expect(pickOldestOpenOrder([{ id: "settled", total: 500, paidAmount: 500 }])).toBeNull();
  });

  it("leaves a 1,000 order at 800 remaining after a 200 payment on account", () => {
    const target = pickOldestOpenOrder(orders)!;
    const allocated = allocationFor(target, 200);
    expect(allocated).toBe(200);
    expect(Number(target.total) - (Number(target.paidAmount) + allocated)).toBe(800);
    expect(paymentStatusAfter(target, allocated)).toBe("PARTIAL");
  });

  it("settles the order in full and reports the rest as unallocated when the payment is larger", () => {
    const target = pickOldestOpenOrder(orders)!;
    expect(allocationFor(target, 1500)).toBe(1000);
    expect(paymentStatusAfter(target, 1000)).toBe("PAID");
  });

  it("never allocates more than what is still owed", () => {
    expect(allocationFor({ id: "po-2", total: 500, paidAmount: 100 }, 1000)).toBe(400);
    expect(allocationFor({ id: "settled", total: 500, paidAmount: 500 }, 100)).toBe(0);
  });
});
