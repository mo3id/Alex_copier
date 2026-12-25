import { describe, expect, it } from "vitest";
import { currentAuditTx, withAuditTx } from "@/lib/audit-context";

/**
 * A rolled-back transaction must not leave an audit row behind. The row joins
 * the transaction only when the transaction is registered, so this covers the
 * registration itself: a caller with no request store (a script, a cron, a
 * route that never opened one) still has its transaction known, and a
 * transaction that throws gives the previous state back.
 */
describe("the open transaction is registered for the audit hook", () => {
  it("registers a transaction for a caller that has no request store", async () => {
    const tx = { marker: "tx-1" };
    const seen = await withAuditTx(tx, async () => currentAuditTx());
    expect(seen).toBe(tx);
    expect(currentAuditTx()).toBeNull();
  });

  it("keeps the outer transaction when a nested one closes, and restores it on throw", async () => {
    const outer = { marker: "outer" };
    const inner = { marker: "inner" };
    await withAuditTx(outer, async () => {
      await withAuditTx(inner, async () => {
        expect(currentAuditTx()).toBe(inner);
      });
      expect(currentAuditTx()).toBe(outer);
      await expect(
        withAuditTx(inner, async () => {
          throw new Error("the business write failed");
        }),
      ).rejects.toThrow("the business write failed");
      expect(currentAuditTx()).toBe(outer);
    });
  });
});
