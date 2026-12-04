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
