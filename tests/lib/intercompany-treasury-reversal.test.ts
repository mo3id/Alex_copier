import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { id: string; reason: string; options?: { skipOwnEntry?: boolean } }[]);

vi.mock("@/lib/treasury", () => ({
  postTreasuryTransaction: vi.fn(),
  requireCompanyTreasury: vi.fn(async () => ({ id: "treasury-1" })),
  reverseTreasuryTransaction: vi.fn(
    async (_tx: unknown, id: string, _actor: string, reason: string, options?: { skipOwnEntry?: boolean }) => {
      calls.push({ id, reason, options });
      return { id: `reversal-${id}` };
    },
  ),
  TreasuryError: class TreasuryError extends Error {
    code: string;
    constructor(message: string, code = "TREASURY_ERROR") {
      super(message);
      this.code = code;
    }
  },
}));

import { reverseInterCompanyTreasury } from "@/lib/intercompany-treasury";

const tx = {
  treasuryTransaction: {
    findMany: async (args: { where?: { reversedTransactionId?: unknown } }) =>
      args.where?.reversedTransactionId ? [] : [{ id: "tx-cash" }],
  },
};

describe("deleting an internal sale reverses its cash collection too", () => {
  it("passes skipOwnEntry so the invoice's own entry is the only reversal", async () => {
    calls.length = 0;
    // The invoice delete closes out the invoice entry (cash leg included), so the
    // voucher reversal must not post a second entry — and must not refuse.
    await reverseInterCompanyTreasury(tx as never, "SO-2026-000081", "u1", { skipOwnEntry: true });
    expect(calls.map((c) => c.id)).toEqual(["tx-cash"]);
    expect(calls[0]?.options).toEqual({ skipOwnEntry: true });
  });
});
