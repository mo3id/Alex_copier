import { describe, expect, it, vi } from "vitest";
import { customersForCompany, customerCompanyIds } from "@/lib/customer-company-tabs";
import { buildCompanyPerformance, expiringContractWhere } from "@/lib/dashboard";
import { pickDefaultCompanyId } from "@/lib/default-company";
import { ensureDefaultTreasury } from "@/lib/treasury";

describe("QA Round 14 fixes", () => {
  it("Blocker 1 (W3): customersForCompany supports light payload companyIds without ledgers", () => {
    const lightCustomers = [
      { id: "c1", name: "عميل 1", companyIds: ["comp_a"] },
      { id: "c2", name: "عميل 2", companyIds: ["comp_b"] },
      { id: "c3", name: "عميل مشترك", companyIds: ["comp_a", "comp_b"] },
    ];
    expect(customerCompanyIds(lightCustomers[0])).toEqual(["comp_a"]);
    expect(customersForCompany(lightCustomers, "comp_a").map((c) => c.id)).toEqual(["c1", "c3"]);
  });

  it("Bug 4 (65): ensureDefaultTreasury creates a company MAIN treasury instead of falling back to shared treasury", async () => {
    const tx = {
      treasury: {
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({
          id: "tr_comp_new",
          companyId: "comp_new",
          code: "MAIN",
          name: "الخزينة الرئيسية",
        }),
      },
    };

    const result = await ensureDefaultTreasury(tx as never, "comp_new");
    expect(result.companyId).toBe("comp_new");
    expect(tx.treasury.findFirst).toHaveBeenCalledTimes(2);
    expect(tx.treasury.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_code: { companyId: "comp_new", code: "MAIN" } },
      }),
    );
  });

  it("Bug 5 (72): buildCompanyPerformance clamps net sales at 0 when returns exceed monthly sales", () => {
    const companies = [{ id: "c1", name: "شركة القطاعي", nameAr: "شركة القطاعي" }];
    const finance = {
      c1: {
        sales: { _sum: { total: 0, tradeInTotal: 0 } },
        purchases: { _sum: { total: 0 } },
        expenses: { _sum: { amount: 0 } },
        collections: 0,
        openRequests: 0,
        returns: 100,
      },
    };
    const rows = buildCompanyPerformance(companies, finance);
    expect(rows[0].sales).toBe(0);
    expect(rows[0].returns).toBe(100);
  });

  it("Bug 21 (71): pickDefaultCompanyId requires explicit selection when multiple companies exist and defaults only for single-company scope", () => {
    const companies = [
      { id: "test1", name: "شركة تيست ٢" },
      { id: "test2", name: "شركة مؤمن تيست كيو إيه" },
      { id: "real1", name: "شركة القطاعي" },
    ];
    // By design in src/lib/default-company.ts: returns "" when >1 company so user picks explicitly.
    expect(pickDefaultCompanyId(companies)).toBe("");
    expect(pickDefaultCompanyId([{ id: "real1", name: "شركة القطاعي" }])).toBe("real1");
    expect(pickDefaultCompanyId(companies, "test1")).toBe("test1");
  });

  it("Bug 31: expiringContractWhere enforces startDate <= now and 30-day window", () => {
    const now = new Date("2026-12-06T12:00:00.000Z");
    const where = expiringContractWhere(now);
    expect(where.status).toBe("ACTIVE");
    expect(where.startDate).toEqual({ lte: now });
    expect(where.endDate.gte.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(where.endDate.lte.getTime()).toBeGreaterThan(now.getTime());
  });
});
