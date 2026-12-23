import type { ReasonConfirmResult } from "@/components/UIProvider";

/**
 * The client half of the overdraft rule.
 *
 * The server answers 409 with the numbers in Arabic and this code; the screen
 * shows them, asks for a written reason, and only then replays the same request
 * with the acceptance attached. Used by every path that takes money out of a
 * treasury, so the accountant sees one dialog with the same wording wherever he
 * hits it.
 */
export const INSUFFICIENT_FUNDS_CODE = "INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED";

export interface OverdraftAcceptance {
  confirmInsufficientBalance: true;
  insufficientBalanceReason: string;
}

type AskReason = (options: {
  title?: string;
  message: string;
  confirmLabel?: string;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  dismissOnBackdrop?: boolean;
}) => Promise<ReasonConfirmResult>;

export function isInsufficientFunds(data: unknown): boolean {
  return Boolean(data && typeof data === "object" && (data as { code?: string }).code === INSUFFICIENT_FUNDS_CODE);
}

export async function askOverdraftAcceptance(
  askReason: AskReason,
  data: unknown,
): Promise<OverdraftAcceptance | null> {
  const message = (data as { error?: string } | null)?.error || "رصيد الخزينة لا يكفي لصرف المبلغ المطلوب.";
  // A negative balance is allowed by design (cash can leave before it is
  // recorded, and the dashboard flags it). So this is a warning that asks for a
  // reason, not a refusal: the title used to read "الرصيد غير كافٍ", which the
  // accountant read as "the system said no" while the button underneath let him
  // continue. One behaviour, one message.
  const result = await askReason({
    title: "تحذير: الرصيد هيبقى سالب",
    message: `${message}\n\nده مش رفض — النظام بيسمح بالرصيد السالب، واللوحة بتنبه عليه. اكتب سبب الصرف عشان يتسجل في سجل الاعتمادات، أو اضغط «إلغاء».`,
    confirmLabel: "متابعة مع رصيد سالب",
    reasonLabel: "سبب الصرف مع رصيد غير كافٍ (مطلوب)",
    reasonPlaceholder: "مثال: صرف مرتبات قبل تحصيل إيرادات الشهر",
    dismissOnBackdrop: false,
  });
  const reason = result.reason.trim();
  if (!result.confirmed || !reason) return null;
  return { confirmInsufficientBalance: true, insufficientBalanceReason: reason };
}
