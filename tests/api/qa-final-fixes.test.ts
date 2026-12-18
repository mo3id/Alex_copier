import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextContractNumber } from "@/lib/contract-number";
import { requireCompanyTreasury, TreasuryError } from "@/lib/treasury";
import { postSaleReceiptToTreasury } from "@/lib/sales-treasury";

const { engineerCreateMock, requireActionMock, requireAuthMock } = vi.hoisted(() => ({
  engineerCreateMock: vi.fn(),
  requireActionMock: vi.fn(),
  requireAuthMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn(), create: engineerCreateMock },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { create: vi.fn() },
        engineer: { create: engineerCreateMock },
      }),
    ),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: vi.fn(),
  requireAction: requireActionMock,
  requireAuth: requireAuthMock,
}));

import { POST as createEngineer } from "@/app/api/engineers/route";

describe("QA Final Merged fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Bug 2: requireCompanyTreasury and postSaleReceiptToTreasury reject when company has no active treasury", async () => {
    const tx = {
      treasury: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
      },
    };

    await expect(requireCompanyTreasury(tx as never, "comp_empty")).rejects.toThrow(TreasuryError);
    await expect(
      postSaleReceiptToTreasury(tx as never, {
        companyId: "comp_empty",
        customerId: "cust_1",
        orderId: "ord_1",
        amount: 100,
        transactionDate: new Date(),
        actorId: "u1",
      }),
    ).rejects.toMatchObject({ code: "NO_COMPANY_TREASURY", status: 400 });
  });

  it("Bugs 3 & 4: POST /api/engineers accepts string areas and phone without password", async () => {
    requireActionMock.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    engineerCreateMock.mockResolvedValue({
      id: "eng_1",
      name: "مهندس تيست",
      phone: "01012345678",
      areas: [{ areaName: "تيست ٢", isDefault: true }],
      skills: [],
      user: null,
    });

    const req = new Request("http://localhost/api/engineers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "مهندس تيست",
        phone: "01012345678",
        baseSalary: 5000,
        transportAllowance: 500,
        commissionRate: 5,
        areas: ["تيست ٢"],
      }),
    });

    const res = await createEngineer(req);
    expect(res.status).toBe(201);
    expect(engineerCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "مهندس تيست",
          userId: null,
          areas: {
            create: [{ areaName: "تيست ٢", isDefault: true }],
          },
        }),
      }),
    );
  });

  it("Bug 14/81: nextContractNumber uses DocumentSequence so deleted contract numbers are not reused", async () => {
    let seq = 3;
    const tx = {
      contract: {
        findFirst: vi.fn().mockResolvedValue({ contractNumber: "CTR-2026-0002" }),
      },
      documentSequence: {
        findUnique: vi.fn().mockResolvedValue({ lastNumber: seq }),
        upsert: vi.fn().mockImplementation(async () => {
          seq += 1;
          return { lastNumber: seq };
        }),
      },
    };

    const num = await nextContractNumber(tx, new Date("2026-12-06T12:00:00Z"));
    expect(num).toBe("CTR-2026-0004");
  });
});

// These routes cache their reference lists through next/cache. In a unit test
// the cache is a pass-through, so the route reads the mocked database exactly
// as it did before, and the invalidation is a no-op call.
vi.mock("next/cache", () => ({
  unstable_cache: (load: unknown) => load,
  revalidateTag: vi.fn(),
}));
