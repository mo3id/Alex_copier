import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unreceiveRemovesJournal } from "@/lib/purchase-journal";

/**
 * Momen's rule: cancelling a receipt takes the invoice entry off the books and
 * receiving it again puts it back. Before this, un-receiving left the entry in
 * place — inventory debit 750 with zero stock in the warehouse.
 */
describe("un-receiving an order removes its invoice entry", () => {
  it("drops the entry only on the received -> not-received move", () => {
    expect(unreceiveRemovesJournal(true, false)).toBe(true);
  });

  it("keeps the entry for every other transition", () => {
    expect(unreceiveRemovesJournal(false, true)).toBe(false);
    expect(unreceiveRemovesJournal(true, true)).toBe(false);
    expect(unreceiveRemovesJournal(false, false)).toBe(false);
  });

  it("the route deletes the entry instead of re-posting it", () => {
    const source = readFileSync(join(process.cwd(), "src/app/api/purchases/[id]/route.ts"), "utf8");
    const block = source.slice(source.indexOf("unreceiveRemovesJournal(wasReceived, becomesReceived)"));
    const branch = block.slice(0, block.indexOf("} else {"));
    expect(branch).toContain("deletePurchaseJournal(tx, id)");
    expect(branch).not.toContain("syncPurchaseJournal");
  });
});
