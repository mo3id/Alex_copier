import { describe, expect, it, vi } from "vitest";
import {
  INSUFFICIENT_FUNDS_CONFIRM_CODE,
  checkOverdraft,
  insufficientFundsMessage,
  readOverdraftConfirmation,
} from "@/lib/treasury-funds";
import { formatMoneyAr } from "@/lib/format-number";

function clientWith(treasury: { id: string; name: string; currentBalance: number; allowNegative: boolean } | null) {
  const audit = vi.fn().mockResolvedValue(undefined);
  return {
    audit,
    client: {
      treasury: { findUnique: vi.fn().mockResolvedValue(treasury) },
      approvalLog: { create: audit },
    },
  };
}

describe("treasury overdraft rule", () => {
  it("states the balance, the amount and the shortfall in Arabic", () => {
    const message = insufficientFundsMessage({ treasuryName: "خزينة القطاعي", balance: -24890, amount: 1000000 });
    expect(message).toContain("خزينة القطاعي");
    expect(message).toContain(formatMoneyAr(1000000));
    expect(message).toContain(formatMoneyAr(1024890));
  });

  it("lets a covered payment through without asking", async () => {
    const { client, audit } = clientWith({ id: "t1", name: "خزينة", currentBalance: 500, allowNegative: false });
    const result = await checkOverdraft(client, { treasuryId: "t1", amount: 200, actorId: "u1", body: {} });
    expect(result.accepted).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  });

  it("asks before an uncovered payment, and refuses without a reason", async () => {
    const { client, audit } = clientWith({ id: "t1", name: "خزينة", currentBalance: 100, allowNegative: false });
    const result = await checkOverdraft(client, { treasuryId: "t1", amount: 500, actorId: "u1", body: {} });
    expect(result.accepted).toBe(false);
    expect(result.message).toContain(formatMoneyAr(400));
    expect(audit).not.toHaveBeenCalled();
  });

  it("accepts and logs the reason once the user confirmed", async () => {
    const { client, audit } = clientWith({ id: "t1", name: "خزينة", currentBalance: 100, allowNegative: false });
    const result = await checkOverdraft(client, {
      treasuryId: "t1",
      amount: 500,
      actorId: "u1",
      body: { confirmInsufficientBalance: true, insufficientBalanceReason: "صرف مرتبات قبل التحصيل" },
    });
    expect(result.accepted).toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    const entry = audit.mock.calls[0][0] as { data: { action: string; notes: string } };
    expect(entry.data.action).toBe("TREASURY_PAYMENT_OVERDRAFT");
    expect(entry.data.notes).toContain("صرف مرتبات قبل التحصيل");
  });

  it("does not ask when the treasury is allowed to go negative", async () => {
    const { client } = clientWith({ id: "t1", name: "خزينة", currentBalance: -5000, allowNegative: true });
    const result = await checkOverdraft(client, { treasuryId: "t1", amount: 900, actorId: "u1", body: {} });
    expect(result.accepted).toBe(true);
  });

  it("reads the acceptance from a request body defensively", () => {
    expect(readOverdraftConfirmation(null)).toEqual({
      confirmInsufficientBalance: false,
      insufficientBalanceReason: undefined,
    });
    expect(
      readOverdraftConfirmation({ confirmInsufficientBalance: true, insufficientBalanceReason: "سبب" }),
    ).toEqual({ confirmInsufficientBalance: true, insufficientBalanceReason: "سبب" });
  });

  it("uses one code everywhere so every screen can recognise it", () => {
    expect(INSUFFICIENT_FUNDS_CONFIRM_CODE).toBe("INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED");
  });
});
