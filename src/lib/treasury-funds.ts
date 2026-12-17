import { formatMoneyAr } from "./format-number";
import { writeDeleteAudit } from "./guarded-delete";

/**
 * Paying out of a treasury that cannot cover it.
 *
 * A negative treasury is a fact of this business: several live treasuries are
 * already below zero, so a hard block would stop the accountant instead of
 * protecting him. The rule is therefore "say the numbers, take a written
 * reason, then allow it" — one code and one message shared by every path that
 * takes money out (payment vouchers, expenses, advances, investor payments,
 * supplier and customer payments, transfers).
 */
export const INSUFFICIENT_FUNDS_CONFIRM_CODE = "INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED";

export function insufficientFundsMessage(input: {
  treasuryName: string;
  balance: number;
  amount: number;
}): string {
  const balance = Number(input.balance) || 0;
  const amount = Number(input.amount) || 0;
  const shortfall = Math.round((amount - balance) * 100) / 100;
  const after = Math.round((balance - amount) * 100) / 100;
  return [
    `رصيد «${input.treasuryName}» الحالي ${formatMoneyAr(balance)}.`,
    `المبلغ المطلوب صرفه ${formatMoneyAr(amount)}، أي أكتر من الرصيد بـ ${formatMoneyAr(shortfall)}.`,
    `لو كمّلت، رصيد الخزينة هيبقى ${formatMoneyAr(after)}.`,
  ].join("\n");
}

/** The reason is required, and it is what the approval log keeps. */
export function assertOverdraftReason(reason: unknown): string {
  const text = typeof reason === "string" ? reason.trim() : "";
  return text;
}

/**
 * Reads the overdraft acceptance the client sends back after the user has seen
 * the numbers and written a reason. Spread into every treasury posting.
 */
export function readOverdraftConfirmation(body: unknown): {
  confirmInsufficientBalance: boolean;
  insufficientBalanceReason: string | undefined;
} {
  const b = (body ?? {}) as { confirmInsufficientBalance?: unknown; insufficientBalanceReason?: unknown };
  return {
    confirmInsufficientBalance: b.confirmInsufficientBalance === true,
    insufficientBalanceReason:
      typeof b.insufficientBalanceReason === "string" ? b.insufficientBalanceReason : undefined,
  };
}

type TreasuryRow = { id: string; name: string; currentBalance: number; allowNegative: boolean };

type TreasuryReader = {
  treasury: {
    findUnique: (args: { where: { id: string }; select: Record<string, boolean> }) => Promise<unknown>;
  };
};

export interface OverdraftCheck {
  /** True when the money may leave: the treasury covers it, or the user accepted and gave a reason. */
  accepted: boolean;
  /** The Arabic message to show (or return as the 409 body) when it may not. */
  message: string;
}

/**
 * The same rule for routes whose service layer posts the treasury transaction
 * itself: the route asks the question first, so money only leaves a treasury it
 * cannot cover after the user has seen the numbers and written why.
 */
export async function checkOverdraft(
  client: TreasuryReader,
  input: { treasuryId?: string | null; amount: number; actorId: string; body: unknown },
): Promise<OverdraftCheck> {
  const treasuryId = typeof input.treasuryId === "string" ? input.treasuryId : null;
  const amount = Number(input.amount) || 0;
  if (!treasuryId || amount <= 0) return { accepted: true, message: "" };
  const treasury = (await client.treasury.findUnique({
    where: { id: treasuryId },
    select: { id: true, name: true, currentBalance: true, allowNegative: true },
  })) as TreasuryRow | null;
  if (!treasury || treasury.allowNegative || treasury.currentBalance >= amount) {
    return { accepted: true, message: "" };
  }

  const body = (input.body ?? {}) as { confirmInsufficientBalance?: unknown; insufficientBalanceReason?: unknown };
  const reason = typeof body.insufficientBalanceReason === "string" ? body.insufficientBalanceReason.trim() : "";
  const message = insufficientFundsMessage({
    treasuryName: treasury.name,
    balance: treasury.currentBalance,
    amount,
  });
  if (body.confirmInsufficientBalance !== true || !reason) {
    return { accepted: false, message };
  }
  await writeDeleteAudit(client, {
    userId: input.actorId,
    action: "TREASURY_PAYMENT_OVERDRAFT",
    entityType: "Treasury",
    entityId: treasury.id,
    reason,
    details: message.replace(/\n/g, " | "),
  });
  return { accepted: true, message: "" };
}
