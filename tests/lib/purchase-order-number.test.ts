import { describe, expect, it, vi } from "vitest";
import { nextDocumentNumber } from "@/lib/document-number";
import { displayOrderReference } from "@/lib/order-reference";

function fakeTx() {
  const counters = new Map<string, number>();
  const locks: string[] = [];
  return {
    locks,
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, key: string) => {
      void strings;
      locks.push(key);
      return 0;
    }),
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
  it("are sequential PO-YYYY-NNNNNN per company and year", async () => {
    const tx = fakeTx();
    const d2026 = new Date("2026-12-04T10:00:00Z");
    const d2027 = new Date("2027-01-10T10:00:00Z");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d2026, "coA")).toBe("PO-2026-000001");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d2026, "coA")).toBe("PO-2026-000002");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d2026, "coB")).toBe("PO-2026-000001");
    expect(await nextDocumentNumber(tx as never, "PURCHASE", d2027, "coA")).toBe("PO-2027-000001");
  });

  it("produces no gaps or duplicates under concurrent creates and acquires advisory lock", async () => {
    const tx = fakeTx();
    const d = new Date("2026-12-04T10:00:00Z");
    const [n1, n2] = await Promise.all([
      nextDocumentNumber(tx as never, "PURCHASE", d, "coA"),
      nextDocumentNumber(tx as never, "PURCHASE", d, "coA"),
    ]);
    expect(new Set([n1, n2])).toEqual(new Set(["PO-2026-000001", "PO-2026-000002"]));
    expect(tx.locks).toEqual(["document-sequence:PURCHASE:coA:2026", "document-sequence:PURCHASE:coA:2026"]);
  });

  it("keeps return numbering unchanged", async () => {
    const tx = fakeTx();
    expect(await nextDocumentNumber(tx as never, "RETURN", new Date("2026-12-04T10:00:00Z"))).toBe("RET-2026-000001");
  });

  it("displays legacy POs with null orderNumber using displayOrderReference", () => {
    const legacyPo = { id: "cm123456abcdefgh", orderNumber: null as string | null };
    const display = legacyPo.orderNumber || displayOrderReference(legacyPo.id, "PO");
    expect(display).toBe("PO-ABCDEFGH");
  });
});
