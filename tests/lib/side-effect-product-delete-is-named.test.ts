import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const tradeIn = readFileSync("src/lib/trade-in-items.ts", "utf8");
const replacement = readFileSync("src/lib/machine-replacement.ts", "utf8");
const hook = readFileSync("src/lib/prisma.ts", "utf8");

/**
 * حذف تابع لازم يقول أي حاجة اتحذفت.
 *
 * The audit log carried DELETE rows on Product with no id and no name, written
 * when an invoice was cancelled or a machine swap was undone: the device rows
 * those flows created go with them, and afterwards nobody could say which item
 * had gone or what caused it.
 *
 * The answer to "does cancelling an invoice delete a catalog product?" is no:
 * both paths only touch rows the flow itself created (`isTradeIn: true`, or the
 * replacement's own product row).
 */
describe("a product deleted as a side effect", () => {
  it("is only ever a row the flow created, never catalog stock", () => {
    // The delete is scoped to the rows this flow created.
    expect(tradeIn).toContain("doomed.map((row) => row.id) }, isTradeIn: true }");
    expect(tradeIn).not.toContain("deleteMany({ where: { id: { in: uniqueIds }, isTradeIn: true } })");
    expect(tradeIn).not.toMatch(/product\.deleteMany\(\{ where: \{ id: \{ in: uniqueIds \} \} \}\)/);
  });

  it("is logged with its id, its name, the reason and the document that caused it", () => {
    expect(tradeIn).toContain('claimAudit("Product");');
    expect(tradeIn).toContain("entityId: row.id,");
    expect(tradeIn).toContain("salesOrderId: orderId,");
    expect(tradeIn).toContain("reason:");
    expect(replacement).toContain("entityId: doomedProduct.id,");
    expect(replacement).toContain("machineReplacementId: replacement.id,");
  });

  it("names the single row a bulk delete removed", () => {
    expect(hook).toContain("if (only && typeof only.id === \"string\") entityId = only.id;");
  });
});
