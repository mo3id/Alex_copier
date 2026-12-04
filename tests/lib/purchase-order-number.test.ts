import { describe, expect, it, vi } from "vitest";
import { nextDocumentNumber } from "@/lib/document-number";

function fakeTx() {
  const counters = new Map<string, number>();
  return {
    $executeRaw: vi.fn(async () => 0),
    documentSequence: {
      upsert: vi.fn(async ({ where, create }: { where: { documentType_year: { documentType: string; year: number } }; create: { lastNumber: number } }) => {
        const k = `${where.documentType_year.documentType}:${where.documentType_year.year}`;
        const next = (counters.get(k) ?? 0) + 1;
        counters.set(k, next);
        void create;
        return { lastNumber: next };
      }),
    },
  };
}

describe("purchase order numbers", () => {
  it("are sequential PO-YYYY-NNNNNN per company", async () => {
    const tx = fakeTx();
    const d = new Date("2026-12-04T10:00:00Z");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d, "coA")).toBe("PO-2026-000001");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d, "coA")).toBe("PO-2026-000002");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d, "coB")).toBe("PO-2026-000001");
  });
  it("keeps return numbering unchanged", async () => {
    const tx = fakeTx();
    expect(await nextDocumentNumber(tx as never, "RETURN", new Date("2026-12-04T10:00:00Z"))).toBe("RET-2026-000001");
  });
});
