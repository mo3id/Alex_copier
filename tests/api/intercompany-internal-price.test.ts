import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: vi.fn().mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" }),
  requireAuth: vi.fn().mockResolvedValue({ id: "u1" }),
}));

import { POST } from "@/app/api/sales/intercompany/route";

const base = {
  fromCompanyId: "a",
  toCompanyId: "b",
  customerId: "c",
  orderType: "SPARE_PART_SALE",
  paymentMethod: "CREDIT",
};

describe("inter-company sale internal price (QA7 T2)", () => {
  it.each([0, -5])("rejects an internal purchase price of %s with an Arabic message", async (price) => {
    const res = await POST(
      new Request("http://x", {
        method: "POST",
        body: JSON.stringify({ ...base, items: [{ productId: "p", quantity: 1, internalPrice: price, customerPrice: 150 }] }),
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("INVALID_INTERCOMPANY_ITEMS");
    expect(body.error).toContain("سعر الشراء الداخلي");
  });
});
