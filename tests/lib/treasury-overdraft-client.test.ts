import { describe, expect, it, vi } from "vitest";
import { askOverdraftAcceptance, INSUFFICIENT_FUNDS_CODE } from "@/lib/treasury-overdraft-client";

describe("overdraft confirmation wording", () => {
  const warning = "المتاح ٥٠٠. المطلوب ٧٠٠. لو كمّلت، رصيد الخزينة هيبقى -٢٠٠ ج.م.";
  it("keeps the server's figures once and tells the operator how to continue or cancel", async () => {
    const ask = vi.fn().mockResolvedValue({ confirmed: true, reason: " اختبار " });
    await expect(askOverdraftAcceptance(ask, { code: INSUFFICIENT_FUNDS_CODE, error: warning })).resolves.toEqual({
      confirmInsufficientBalance: true, insufficientBalanceReason: "اختبار",
    });
    const message = ask.mock.calls[0][0].message as string;
    expect(message).toContain(warning);
    expect(message).toContain("اضغط «إلغاء»");
    expect(message.match(/لو كمّلت/g)).toHaveLength(1);
  });
  it("does not accept a cancelled or empty reason", async () => {
    const ask = vi.fn().mockResolvedValueOnce({ confirmed: false, reason: "اختبار" }).mockResolvedValueOnce({ confirmed: true, reason: " " });
    await expect(askOverdraftAcceptance(ask, {})).resolves.toBeNull();
    await expect(askOverdraftAcceptance(ask, {})).resolves.toBeNull();
  });
});
