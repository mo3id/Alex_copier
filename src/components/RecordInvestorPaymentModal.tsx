"use client";

import { useMemo, useRef, useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { Save, Wallet, AlertCircle, Trash2, Sparkles } from "lucide-react";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { useI18n, type TFn } from "@/i18n/context";
import { apiErrorMessage } from "@/lib/api-client";
import { notifyDataChanged } from "@/lib/data-events";
import { formatEgyptDateISO } from "@/lib/datetime";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import DateField from "@/components/DateField";

export interface InvestorForPayment {
  id: string;
  name: string;
  companyId?: string | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
  investedAmount: number;
  monthlyProfit: number;
  totalProfits?: number;
  totalPaid?: number;
  profitBalance?: number;
}

export interface InvestorTreasuryOption {
  id: string;
  name: string;
  type: string;
  companyId: string | null;
  currentBalance: number;
  isDefault: boolean;
}

export interface InvestorPaymentEditTarget {
  id: string;
  amount: number;
  date: string;
  label: string;
  docNumber?: string;
  treasuryId?: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  investor: InvestorForPayment | null;
  treasuries: InvestorTreasuryOption[];
  onSuccess: () => void;
  payment?: InvestorPaymentEditTarget | null;
  canDelete?: boolean;
}

const PAYMENT_METHODS = (t: TFn) => ([
  { value: "كاش", label: t("ui.cashInCashFromThe") },
  { value: "تحويل بنكي", label: t("ui.bankTransfer") },
  { value: "شيك", label: t("ui.bankCheque") },
  { value: "أخرى", label: t("ui.other") },
]);

export default function RecordInvestorPaymentModal({
  open,
  onClose,
  investor,
  treasuries,
  onSuccess,
  payment,
  canDelete = true,
}: Props) {
  const { t } = useI18n();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const askReason = useReasonConfirm();
  const confirmAction = useConfirm();
  const clientReqRef = useRef<string | null>(null);

  const cid = investor?.companyId;
  const matchingTreasuries = useMemo(
    () => (cid ? treasuries.filter((tr) => tr.companyId === cid || tr.companyId === null) : treasuries),
    [treasuries, cid],
  );

  const defaultTreasury =
    (cid ? matchingTreasuries.find((tr) => tr.companyId === cid && tr.isDefault) : undefined) ||
    (cid ? matchingTreasuries.find((tr) => tr.companyId === cid) : undefined) ||
    matchingTreasuries.find((tr) => tr.isDefault) ||
    matchingTreasuries[0];
  const defaultTreasuryId = payment?.treasuryId || defaultTreasury?.id || "";

  const [amount, setAmount] = useState(() => (payment ? String(payment.amount) : ""));
  const [paymentDate, setPaymentDate] = useState(() =>
    payment ? formatEgyptDateISO(payment.date) : formatEgyptDateISO(new Date()),
  );
  const [treasuryId, setTreasuryId] = useState(() => defaultTreasuryId);
  const [paymentMethod, setPaymentMethod] = useState(t("ui.cash_4"));
  const [docNumber, setDocNumber] = useState("");
  const [notes, setNotes] = useState(() => (payment ? payment.label : ""));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState("");

  if (!open || !investor) return null;

  const totalProfits = investor.totalProfits ?? 0;
  const totalPaid = investor.totalPaid ?? 0;
  const currentBalance = investor.profitBalance ?? totalProfits - totalPaid;
  const numAmount = parseFloat(amount || "0");
  const balanceBeforeThisPayment = currentBalance + (payment ? Number(payment.amount) || 0 : 0);
  const newBalance = balanceBeforeThisPayment - (Number.isFinite(numAmount) ? numAmount : 0);

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (saving || deleting) return;
    setFormError("");

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      const msg = t("ui.theAmountMustBeGreater_2");
      setFormError(msg);
      toastError(msg);
      return;
    }

    let advanceConfirmed = false;
    if (newBalance < 0) {
      const proceed = await confirmAction({
        title: t("ui.continueAsADownPayment"),
        message: t("ui.theAmountEnteredP1Egp", { p1: formatNumberAr(numAmount), p2: formatNumberAr(Math.max(0, balanceBeforeThisPayment)), p3: formatNumberAr(Math.abs(newBalance)) }),
        confirmLabel: t("ui.continueAsADownPayment"),
      });
      if (!proceed) {
        // Cancelling is an outcome, not silence: the handler stops here and the
        // user is told nothing was sent.
        toastInfo(t("common.cancelledNotice"));
        return;
      }
      advanceConfirmed = true;
    }

    if (!payment && !clientReqRef.current) {
      clientReqRef.current = globalThis.crypto.randomUUID();
    }

    setSaving(true);
    try {
      const url = payment
        ? `/api/investors/${investor.id}/payments/${payment.id}`
        : `/api/investors/${investor.id}/payments`;
      const res = await fetch(url, {
        method: payment ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          payment
            ? {
                amount: numAmount,
                paymentDate: paymentDate || undefined,
                treasuryId: treasuryId || undefined,
                description: notes.trim() || undefined,
              }
            : {
                amount: numAmount,
                paymentDate: paymentDate || undefined,
                treasuryId: treasuryId || undefined,
                companyId: investor.companyId || undefined,
                paymentMethod,
                docNumber: docNumber.trim() || undefined,
                notes: notes.trim() || undefined,
                clientRequestId: clientReqRef.current,
                confirmAdvance: advanceConfirmed,
              },
        ),
      });

      let data = await res.json().catch(() => null);
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        const retry = await fetch(
          payment
            ? `/api/investors/${investor.id}/payments/${payment.id}`
            : `/api/investors/${investor.id}/payments`,
          {
            method: payment ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              amount: numAmount,
              paymentDate: paymentDate || undefined,
              treasuryId: treasuryId || undefined,
              description: notes.trim() || undefined,
              ...(payment
                ? {}
                : {
                    companyId: investor.companyId || undefined,
                    paymentMethod,
                    docNumber: docNumber.trim() || undefined,
                    notes: notes.trim() || undefined,
                    clientRequestId: clientReqRef.current,
                    confirmAdvance: advanceConfirmed,
                  }),
              ...acceptance,
            }),
          },
        );
        data = await retry.json().catch(() => null);
        if (!retry.ok) {
          const msg = data?.error || apiErrorMessage(data, t);
          setFormError(msg);
          toastError(msg);
          return;
        }
      } else if (!res.ok) {
        const msg = data?.error || apiErrorMessage(data, t);
        setFormError(msg);
        toastError(msg);
        return;
      }

      clientReqRef.current = null;
      toastSuccess(
        payment
          ? t("ui.theInvestorPaymentWasUpdated")
          : t("ui.aProfitPaymentOfP1", { p1: formatNumberAr(numAmount), p2: investor.name }),
      );
      notifyDataChanged(["investors", "treasury"]);
      await Promise.resolve(onSuccess());
      onClose();
    } catch {
      const msg = t("ui.anErrorOccurredWhileSaving");
      setFormError(msg);
      toastError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!payment || saving || deleting) return;
    const confirmed = await confirmAction({
      title: t("ui.deleteAndReverseTheInvestor"),
      message: t("ui.areYouSureYouWant_15", { p1: payment.docNumber || "", p2: formatNumberAr(payment.amount) }),
      confirmLabel: t("common.delete"),
    });
    if (!confirmed) return;

    setDeleting(true);
    try {
      const res = await fetch(`/api/investors/${investor.id}/payments/${payment.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("ui.thePaymentWasDeletedAnd"));
      notifyDataChanged(["investors", "treasury"]);
      await Promise.resolve(onSuccess());
      onClose();
    } catch {
      toastError(t("common.error"));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={
        payment
          ? t("ui.editAProfitPaymentP1", { p1: investor.name })
          : t("ui.payAShareOfThe_2", { p1: investor.name })
      }
    >
      <form noValidate onSubmit={handleSubmit} className="space-y-4 text-xs sm:text-sm">
        {/* Profit Balance Preview Card */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="font-semibold text-amber-900 flex items-center gap-1.5">
              <Wallet size={16} className="text-amber-700" />
              {t("ui.theInvestorSProfitPosition")}
            </span>
            {currentBalance > 0 && !payment && (
              <button
                type="button"
                onClick={() => setAmount(String(currentBalance))}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-amber-800 border border-amber-300 shadow-2xs hover:bg-amber-100"
              >
                <Sparkles size={12} className="text-amber-600" />
                {t("ui.fillInTheRemainingP1", { p1: formatNumberAr(currentBalance) })}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-white p-2 border border-amber-100">
              <span className="block text-[11px] text-gray-500">{t("ui.theCurrentProfitDue")}</span>
              <span className="text-sm font-black text-amber-900">
                {t("ui.p1Egp_2", { p1: formatNumberAr(currentBalance) })}
              </span>
            </div>

            <div className="rounded-lg bg-white p-2 border border-amber-100">
              <span className="block text-[11px] text-gray-500">{t("ui.theAmountEnteredForPayment")}</span>
              <span className="text-sm font-bold text-emerald-700">
                {Number.isFinite(numAmount) && numAmount > 0 ? t("ui.p1Egp", { p1: formatNumberAr(numAmount) }) : "—"}
              </span>
            </div>

            <div className="rounded-lg bg-white p-2 border border-amber-100 col-span-2 sm:col-span-1">
              <span className="block text-[11px] text-gray-500">{newBalance < 0 ? t("ui.aDownPaymentAfterThe") : t("ui.remainingAfterThePayment")}</span>
              <span className={`text-sm font-black ${newBalance < 0 ? "text-sky-700" : newBalance === 0 ? "text-emerald-700" : "text-amber-900"}`}>
                {t("ui.p1Egp_2", { p1: formatNumberAr(Math.abs(newBalance)) })}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 pt-0.5">
            <span>{t("ui.totalProfits_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(totalProfits) })}</b></span>
            <span>{t("ui.totalPaid_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(totalPaid) })}</b></span>
            <span>{t("ui.monthlyProfit_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr((investor.monthlyProfit || 0)) })}</b></span>
          </div>

          {newBalance < 0 && (
            <p className="text-[11px] text-sky-800 font-medium">
              {t("ui.noteTheAmountIsMore", { p1: formatNumberAr(Math.abs(newBalance)) })}
            </p>
          )}
        </div>

        {formError && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            <AlertCircle size={15} className="shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Treasury & Payment Method */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="treasuryPaid" className="block font-medium text-slate-700">{t("ui.treasuryPaid")}</label>
            <select id="treasuryPaid"
              value={treasuryId}
              onChange={(e) => setTreasuryId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">{t("ui.theCompanySDefaultTreasury")}</option>
              {matchingTreasuries.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {t("ui.p1P2Egp", { p1: treasuryOptionLabel(tr), p2: formatNumberAr(tr.currentBalance) })}
                </option>
              ))}
            </select>
          </div>

          {!payment && (
            <div className="space-y-1.5">
              <label htmlFor="paymentMethod_3" className="block font-medium text-slate-700">{t("ui.paymentMethod_3")}</label>
              <select id="paymentMethod_3"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {PAYMENT_METHODS(t).map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Amount & Date */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="amountPaidEgp" className="block font-medium text-slate-700">{t("ui.amountPaidEgp")}</label>
            <input id="amountPaidEgp"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-bold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="paymentDate_3" className="block font-medium text-slate-700">{t("ui.paymentDate_3")}</label>
            <DateField id="paymentDate_3"
              value={paymentDate}
              onChange={(iso) => setPaymentDate(iso)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
          </div>
        </div>

        {/* Doc Number & Notes */}
        <div className={`grid grid-cols-1 gap-3 ${payment ? "" : "sm:grid-cols-2"}`}>
          {!payment && (
            <div className="space-y-1.5">
              <label className="block font-medium text-slate-700">
                {t("ui.referenceReceiptNumber")} <span className="text-xs text-slate-400">{t("ui.optional_2")}</span>
              </label>
              <input
                type="text"
                placeholder={t("ui.exampleInv001")}
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block font-medium text-slate-700">
              {payment ? t("ui.descriptionAndNotes") : t("ui.notes")}
            </label>
            <input
              type="text"
              placeholder={t("ui.exampleAShareOfThe")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {payment && canDelete && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting || saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 size={15} />
                {deleting ? t("ui.deleting_2") : t("ui.deleteAndReverseThePayment")}
              </button>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
            >
              {t("common.cancel")}
            </button>
            <SubmitButton
              loading={saving}
              label={payment ? t("ui.saveTheEdit") : t("ui.confirmThePayment_2")}
              loadingLabel={t("common.saving")}
              className="bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <Save size={15} />
            </SubmitButton>
          </div>
        </div>
      </form>
    </FormModal>
  );
}
