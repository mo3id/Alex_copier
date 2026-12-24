"use client";

import { useEffect, useState } from "react";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import { useI18n } from "@/i18n/context";
import { apiErrorMessage } from "@/lib/api-client";

/**
 * Deleting a treasury voucher: the dialog, the request and the refusal in one
 * place.
 *
 * The refusal has to survive the click that caused it. The server answers a
 * locked period or a payroll payout with a 409 and a full Arabic sentence, and
 * that sentence is the only thing that tells the user what to do next, so it
 * stays in the dialog (and goes up to the page through `onRefused`, which shows
 * a banner that outlives the dialog). While the request runs the button says so
 * instead of staying silent for the seconds a 30-second budget can take.
 */
export type VoucherDeleteTarget = {
  id: string;
  voucherNumber?: string | null;
  voucherType?: string | null;
  /** Named in the dialog so the person sees what is being removed, not just that
   *  "the financial effect will be reversed". */
  amount?: number | null;
  treasuryName?: string | null;
  direction?: "IN" | "OUT" | string | null;
  isReversed?: boolean | null;
  reversedTransactionId?: string | null;
  reversalOriginalDeleted?: boolean | null;
};

export default function VoucherDeleteDialog({
  voucher,
  onClose,
  onDeleted,
  onRefused,
}: {
  voucher: VoucherDeleteTarget | null;
  onClose: () => void;
  onDeleted: (voucher: VoucherDeleteTarget) => void | Promise<void>;
  onRefused?: (message: string, voucher: VoucherDeleteTarget) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // A refusal belongs to the voucher it was about: opening the dialog for the
  // next row must not show the previous row's answer.
  const openId = voucher?.id ?? "";
  useEffect(() => {
    setError("");
  }, [openId]);

  async function submit(reason: string) {
    if (!voucher) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(t("ui.theDeletionReasonIsRequired"));
      return;
    }
    setBusy(true);
    setError("");
    let deleted = false;
    try {
      const res = await fetch(`/api/treasury/transactions/${voucher.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as { code?: unknown } | null;
      if (!res.ok) {
        // The screen shows the server's own sentence, and the code that names
        // the rule, so a refusal can be repeated to support without guessing.
        const sentence = apiErrorMessage(data, t, "ui.couldNotDeleteTheVoucher", undefined, res.status);
        const code = typeof data?.code === "string" ? data.code : "";
        const message = code ? `${sentence}\nكود الرفض: ${code}` : sentence;
        setError(message);
        onRefused?.(message, voucher);
        return;
      }
      deleted = true;
    } catch {
      const message = t("ui.theConnectionDroppedWhileDeleting");
      setError(message);
      onRefused?.(message, voucher);
    } finally {
      setBusy(false);
    }
    if (deleted) await onDeleted(voucher);
  }

  return (
    <GuardedDeleteDialog
      open={Boolean(voucher)}
      title={t("ui.deleteVoucherP1", { p1: voucher?.voucherNumber ?? "" })}
      consequences={[
        // What is being deleted, named: the voucher kind, its amount and the
        // treasury it moved. A generic "the financial effect will be reversed"
        // asks the person to remember which row they clicked.
        ...(voucher && typeof voucher.amount === "number"
          ? [
              t("ui.deletingVoucherNamed", {
                p1:
                  voucher.voucherType === "TRANSFER"
                    ? t("ui.aTransferBetweenTwoTreasuries")
                    : voucher.voucherType === "RECEIPT"
                      ? t("ui.aReceiptVoucher")
                      : t("ui.aPaymentVoucher"),
                p2: voucher.amount,
                p3: voucher.treasuryName || t("ui.theDefaultTreasury"),
              }),
            ]
          : []),
        voucher?.reversalOriginalDeleted
          ? t("ui.theOriginalVoucherOfThis")
          : voucher?.isReversed || voucher?.reversedTransactionId
            ? t("ui.thisVoucherIsPartOf")
            : voucher?.voucherType === "TRANSFER"
              ? t("ui.thisIsATransferVoucher")
              : t("ui.theFinancialEffectWillBe"),
      ]}
      confirmLabel={t("ui.confirmTheDeletion")}
      busyLabel={t("ui.deleting")}
      placeholder={t("ui.writeTheReasonForDeleting")}
      busy={busy}
      error={error || null}
      onCancel={onClose}
      onConfirm={(reason) => void submit(reason)}
    />
  );
}
