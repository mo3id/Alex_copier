import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemSetting: {
      findUnique: mocks.findUnique,
      upsert: mocks.upsert,
    },
  },
}));

import { DEFAULT_VAT_RATE, normalizeVatRate, resolveTaxRate } from "@/lib/vat";
import { clearVatRateCache, getGlobalVatRate, setGlobalVatRate } from "@/lib/vat-settings";

describe("global VAT setting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearVatRateCache();
  });

  it("defaults to 14% when no SystemSetting row exists", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect(await getGlobalVatRate()).toBe(DEFAULT_VAT_RATE);
    expect(await getGlobalVatRate()).toBe(14);
  });

  it("reads and updates the global VAT rate", async () => {
    mocks.upsert.mockResolvedValue({ defaultVatRate: 15 });
    const updated = await setGlobalVatRate(15);
    expect(updated).toBe(15);
    expect(mocks.upsert).toHaveBeenCalledWith({
      where: { id: "system" },
      update: { defaultVatRate: 15 },
      create: { id: "system", defaultVatRate: 15 },
      select: { defaultVatRate: true },
    });
    mocks.findUnique.mockResolvedValue({ defaultVatRate: 15 });
    expect(await getGlobalVatRate()).toBe(15);
  });

  it("rejects out-of-range VAT rates", async () => {
    await expect(setGlobalVatRate(-1)).rejects.toThrow();
    await expect(setGlobalVatRate(101)).rejects.toThrow();
    await expect(setGlobalVatRate("")).rejects.toThrow();
  });

  it("uses global rate as default for new tax invoices while preserving per-invoice override", () => {
    const globalRate = 15;
    // New tax invoice without explicit rate uses global rate
    expect(resolveTaxRate(true, undefined, globalRate)).toBe(15);
    expect(resolveTaxRate(true, "0", globalRate)).toBe(15);
    // Per-invoice override wins when positive
    expect(resolveTaxRate(true, "5", globalRate)).toBe(5);
    // Plain invoice remains 0
    expect(resolveTaxRate(false, undefined, globalRate)).toBe(0);
    // Existing invoice with stored rate (e.g., 14) keeps its own rate
    expect(normalizeVatRate(14)).toBe(14);
  });
});
