import { describe, expect, it, vi } from "vitest";
import { nextDocumentNumber } from "@/lib/document-number";
import type { PrismaTx } from "@/lib/treasury";

function transactionMock(numbers: number[]) {
  const lock = vi.fn(async () => 1);
  const upsert = vi.fn(async () => ({ lastNumber: numbers.shift()! }));
  return {
    tx: { $executeRaw: lock, documentSequence: { upsert } } as unknown as PrismaTx,
    lock,
    upsert,
  };
}

describe("nextDocumentNumber", () => {
  it("formats separate return and settlement counters by year", async () => {
    const { tx } = transactionMock([12, 3]);

    await expect(nextDocumentNumber(tx, "RETURN", new Date(2026, 0, 1))).resolves.toBe("RET-2026-000012");
    await expect(nextDocumentNumber(tx, "SETTLEMENT", new Date(2026, 0, 1))).resolves.toBe("STL-2026-000003");
  });

  it("takes the transaction lock before each counter increment", async () => {
    const { tx, lock, upsert } = transactionMock([1, 2]);

    await nextDocumentNumber(tx, "RETURN", new Date(2026, 11, 4));
    await nextDocumentNumber(tx, "RETURN", new Date(2026, 11, 4));

    expect(lock).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(upsert.mock.invocationCallOrder[0]);
    expect(lock.mock.invocationCallOrder[1]).toBeLessThan(upsert.mock.invocationCallOrder[1]);
  });
});

describe("nextDocumentNumber per-company purchase numbering", () => {
  it("seeds a company's counter from its own highest number the first time", async () => {
    const lock = vi.fn(async () => 1);
    const findUnique = vi.fn(async () => null);
    const create = vi.fn(async ({ data }: { data: { lastNumber: number } }) => ({ lastNumber: data.lastNumber }));
    const upsert = vi.fn(async () => ({ lastNumber: 1 }));
    const tx = { $executeRaw: lock, documentSequence: { findUnique, create, upsert } } as unknown as PrismaTx;

    const seed = vi.fn(async () => 7);
    await expect(nextDocumentNumber(tx, "PURCHASE", new Date(2026, 5, 1), "company-a", seed)).resolves.toBe("PO-2026-000008");
    expect(seed).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: { documentType: "PURCHASE:company-a", year: 2026, lastNumber: 8 },
      select: { lastNumber: true },
    });
    // The seed is only for the first number of that scope in that year.
    expect(upsert).not.toHaveBeenCalled();
  });

  it("keeps incrementing the company counter once it exists", async () => {
    const lock = vi.fn(async () => 1);
    const findUnique = vi.fn(async () => ({ lastNumber: 8 }));
    const upsert = vi.fn(async () => ({ lastNumber: 9 }));
    const create = vi.fn();
    const tx = { $executeRaw: lock, documentSequence: { findUnique, create, upsert } } as unknown as PrismaTx;
    const seed = vi.fn(async () => 7);

    await expect(nextDocumentNumber(tx, "PURCHASE", new Date(2026, 5, 1), "company-a", seed)).resolves.toBe("PO-2026-000009");
    expect(seed).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("gives two companies their own counters in the same year", async () => {
    const lock = vi.fn(async () => 1);
    const seen = new Map<string, number>();
    const findUnique = vi.fn(async ({ where }: { where: { documentType_year: { documentType: string } } }) => {
      const last = seen.get(where.documentType_year.documentType);
      return last === undefined ? null : { lastNumber: last };
    });
    const create = vi.fn(async ({ data }: { data: { documentType: string; lastNumber: number } }) => {
      seen.set(data.documentType, data.lastNumber);
      return { lastNumber: data.lastNumber };
    });
    const upsert = vi.fn(async ({ where }: { where: { documentType_year: { documentType: string } } }) => {
      const key = where.documentType_year.documentType;
      const next = (seen.get(key) ?? 0) + 1;
      seen.set(key, next);
      return { lastNumber: next };
    });
    const tx = { $executeRaw: lock, documentSequence: { findUnique, create, upsert } } as unknown as PrismaTx;

    await expect(nextDocumentNumber(tx, "PURCHASE", new Date(2026, 5, 1), "company-a", async () => 4)).resolves.toBe("PO-2026-000005");
    await expect(nextDocumentNumber(tx, "PURCHASE", new Date(2026, 5, 1), "company-b", async () => 1)).resolves.toBe("PO-2026-000002");
    await expect(nextDocumentNumber(tx, "PURCHASE", new Date(2026, 5, 1), "company-a", async () => 4)).resolves.toBe("PO-2026-000006");
  });
});
