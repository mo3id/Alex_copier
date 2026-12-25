"use client";

import { useEffect, useRef, useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { Save, Wallet, AlertCircle, Trash2, Link2 } from "lucide-react";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { useI18n, type TFn } from "@/i18n/context";
import { apiErrorMessage } from "@/lib/api-client";
import { notifyDataChanged } from "@/lib/data-events";
import type { SupplierPaymentLite } from "@/lib/supplier-statement";
import DateField from "@/components/DateField";
import { useSaveOnce } from "@/lib/use-save-once";
import { newClientRequestId } from "@/lib/client-request-id";

export interface SupplierForPayment {
  id: string;
  name: string;
  companyId?: string | null;
  company?: { id: string; name: string } | null;
  balance?: number;
  totalPurchases?: number;
  totalPaid?: number;
}

export interface TreasuryOption {
  id: string;
  name: string;
  companyId?: string | null;
  isDefault?: boolean;
  currentBalance?: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  supplier: SupplierForPayment | null;
  companies: Array<{ id: string; name: string }>;
  onSuccess: () => void;
  /** When provided the modal edits/deletes this payment instead of creating one. */
  payment?: SupplierPaymentLite | null;
  canDelete?: boolean;
}

const PAYMENT_METHODS = (t: TFn) => ([
  { value: "كاش", label: t("ui.cashInCash") },
  { value: "صرف نقدية", label: t("ui.cashPaymentFromTheTreasury") },
  { value: "تحويل بنكي", label: t("ui.bankTransfer") },
  { value: "شيك", label: t("ui.bankCheque") },
  { value: "أخرى", label: t("ui.other") },
]);

function toDateInput(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

export default function RecordSupplierPaymentModal({
  open,
  onClose,
  supplier,
  companies,
  onSuccess,
  payment,
  canDelete = true,
}: Props) {
  const { t } = useI18n();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const askReason = useReasonConfirm();
  const confirmAction = useConfirm();

  const [amount, setAmount] = useState(() => (payment ? String(payment.amount) : ""));
  const [paymentDate, setPaymentDate] = useState(() =>
    payment ? toDateInput(payment.paymentDate) : new Date().toISOString().slice(0, 10),
  );
  const [paymentMethod, setPaymentMethod] = useState(() => payment?.paymentMethod || t("ui.cash_4"));
  const [docNumber, setDocNumber] = useState(() => payment?.docNumber || "");
  const [notes, setNotes] = useState(() => payment?.notes || "");
  const [companyId, setCompanyId] = useState(() =>
    payment
      ? payment.companyId || ""
      : supplier?.companyId || companies[0]?.id || "",
  );
  const [treasuries, setTreasuries] = useState<TreasuryOption[]>([]);
  const [treasuryId, setTreasuryId] = useState(() => payment?.treasuryId || "");
  const [saving, setSaving] = useState(false);
  /** The id of the payment save in flight, so a repeat is the same attempt. */
  const requestIdRef = useRef("");
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState("");
  const [confirmOverpay, setConfirmOverpay] = useState(false);

  // The voucher has to say which treasury paid: a company with a branch box and
  // a bank account cannot book every supplier payment against one default box
  // and still reconcile either of them. The list is loaded when the modal opens
  // and defaults to the company's own default treasury.
  useEffect(() => {
    if (!open || !supplier) return;
    let alive = true;
    fetch("/api/treasury?includeShared=true", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data) return;
        const list: TreasuryOption[] = Array.isArray(data) ? data : data.treasuries ?? [];
        setTreasuries(list);
      })
      .catch(() => {
        // The treasury list is what the payment comes out of: an empty dropdown
        // with nothing said looks like «no treasuries» instead of «the request
        // failed».
        toastError(t("ui.couldNotLoadTheTreasuries"));
      });
    return () => {
      alive = false;
    };
  }, [open, supplier]);

  // An empty company picker means "the supplier's own company", and the money
  // must come out of that company's treasury — not the first default treasury in
  // the list, which may belong to another company entirely.
  const effectiveCompanyId = companyId || supplier?.companyId || "";

  useEffect(() => {
    if (!open) return;
    const usable = treasuries.filter(
      (tr) => !effectiveCompanyId || tr.companyId === effectiveCompanyId || tr.companyId === null,
    );
    if (usable.some((tr) => tr.id === treasuryId)) return;
    const fallback = usable.find((tr) => tr.isDefault) ?? usable[0];
    const timer = setTimeout(() => setTreasuryId(fallback?.id ?? ""), 0);
    return () => clearTimeout(timer);
  }, [open, effectiveCompanyId, treasuries, treasuryId]);

  /** One save at a time, synchronously. */
  // Every hook has to run before the early return below: a hook after a
  // conditional return changes the hook order the moment the modal closes, and
  // React answers with error #310 and a broken screen.
  const saveLock = useSaveOnce();

  if (!open || !supplier) return null;

  const currentBalance = supplier.balance ?? 0;
  const numAmount = parseFloat(amount || "0");
  const balanceBeforeThisPayment = currentBalance + (payment ? Number(payment.amount) || 0 : 0);
  const newBalance = balanceBeforeThisPayment - (isNaN(numAmount) ? 0 : numAmount);

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setFormError("");

    if (!numAmount || numAmount <= 0) {
      const msg = t("ui.theAmountMustBeGreater_2");
      setFormError(msg);
      toastError(msg);
      return;
    }
    if (!treasuryId) {
      const msg = t("ui.chooseTheTreasuryToPayFrom");
      setFormError(msg);
      toastError(msg);
      return;
    }
    if (newBalance < 0 && !confirmOverpay) {
      const msg = t("ui.pleaseTickTheConfirmationBox");
      setFormError(msg);
      toastError(msg);
      return;
    }

    // A lock, not a state flag: two clicks in the same frame both read
    // `saving === false` and both pay the supplier.
    if (!saveLock.begin()) return;
    setSaving(true);
    try {
      const url = payment
        ? `/api/suppliers/${supplier.id}/payments/${payment.id}`
        : `/api/suppliers/${supplier.id}/payments`;
      // One id per save attempt, so a repeated submit pays the supplier once.
      const requestId = requestIdRef.current || (requestIdRef.current = newClientRequestId("suppay"));
      const res = await fetch(url, {
        method: payment ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: numAmount,
          paymentDate: paymentDate || undefined,
          paymentMethod,
          docNumber: docNumber.trim() || undefined,
          notes: notes.trim() || undefined,
          companyId: companyId || undefined,
          ...(payment ? {} : { clientRequestId: requestId }),
          treasuryId: treasuryId || undefined,
        }),
      });

      let data = await res.json().catch(() => null);
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        const retry = await fetch(url, {
          method: payment ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: numAmount,
            paymentDate: paymentDate || undefined,
            paymentMethod,
            docNumber: docNumber.trim() || undefined,
            notes: notes.trim() || undefined,
            companyId: companyId || undefined,
            treasuryId: treasuryId || undefined,
            // The same attempt: the first request was refused before it wrote
            // anything, so the confirmed retry must not look like a new payment.
            ...(payment ? {} : { clientRequestId: requestId }),
            ...acceptance,
          }),
        });
        data = await retry.json().catch(() => null);
        if (!retry.ok) {
          const msg = apiErrorMessage(data, t);
          setFormError(msg);
          toastError(msg);
          return;
        }
      } else if (!res.ok) {
        const msg = apiErrorMessage(data, t);
        setFormError(msg);
        toastError(msg);
        return;
      }

      toastSuccess(
        payment
          ? t("payments.updated")
          : t("ui.aPaymentOfP1Egp", { p1: formatNumberAr(numAmount), p2: supplier.name }),
      );
      // The attempt is finished: the next payment is a new one.
      requestIdRef.current = "";
      notifyDataChanged(["suppliers", "purchases", "payments"]);
      onSuccess();
      onClose();
      saveLock.end();
    } catch {
      const msg = t("ui.anErrorOccurredWhileSaving");
      setFormError(msg);
      toastError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!payment) return;
    const confirmed = await confirmAction({
      title: t("payments.deleteTitle"),
      // Say what the money does, not just "delete this payment": the voucher is
      // reversed and its entry is closed out with a reversal, and an order it
      // was paid against goes back to unpaid.
      message: [
        t("ui.theSupplierPaymentIsDeleted"),
        t("ui.itsTreasuryVoucherIsReversedWithAmount", { p1: formatNumberAr(Number(payment.amount ?? 0)) }),
        ...(payment.purchaseOrderId ? [t("ui.thePurchaseOrderGoesBackToUnpaid")] : []),
      ].join("\n"),
      confirmLabel: t("common.delete"),
    });
    if (!confirmed) return;

    setDeleting(true);
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}/payments/${payment.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("payments.deleted"));
      notifyDataChanged(["suppliers", "purchases", "payments"]);
      onSuccess();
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
          ? `${t("payments.editTitle")} — ${supplier.name}`
          : t("ui.recordAPaymentMadeTo", { p1: supplier.name })
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs sm:text-sm">
        {/* Balance Preview Header Card */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-amber-900 flex items-center gap-1.5">
              <Wallet size={16} className="text-amber-700" />
              {t("ui.theSupplierSCurrentAccount")}
            </span>
            {currentBalance > 0 && (
              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                {t("ui.credit_3")}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-3">
            <div className="rounded-lg bg-white p-2 border border-amber-100">
              <span className="block text-[11px] text-gray-500">{t("ui.theCurrentBalanceDue")}</span>
              <span className="text-sm font-black text-amber-900">
                {t("ui.p1Egp_2", { p1: formatNumberAr(currentBalance) })}
              </span>
            </div>

            <div className="rounded-lg bg-white p-2 border border-amber-100">
              <span className="block text-[11px] text-gray-500">{t("ui.theAmountEnteredForThe")}</span>
              <span className="text-sm font-bold text-emerald-700">
                {numAmount > 0 ? t("ui.p1Egp", { p1: formatNumberAr(numAmount) }) : "—"}
              </span>
            </div>

            <div className="rounded-lg bg-white p-2 border border-amber-100 col-span-2 sm:col-span-1">
              <span className="block text-[11px] text-gray-500">{t("ui.remainingAfterThePayment_2")}</span>
              <span className={`text-sm font-black ${newBalance <= 0 ? "text-emerald-700" : "text-amber-900"}`}>
                {t("ui.p1Egp_2", { p1: formatNumberAr(newBalance) })}
              </span>
            </div>
          </div>

          {newBalance < 0 && (
            <div className="space-y-2 pt-1">
              <p className="text-[11px] text-emerald-700 font-medium">
                {t("ui.noteTheAmountIsMore_2", { p1: formatNumberAr(Math.abs(newBalance)) })}
              </p>
              <label className="flex items-center gap-2 rounded-lg border border-amber-300 bg-white p-2 text-xs font-semibold text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmOverpay}
                  onChange={(e) => setConfirmOverpay(e.target.checked)}
                  className="h-4 w-4 rounded border-amber-400 text-amber-600"
                />
                <span>{t("ui.iConfirmPayingMoreThan")}</span>
              </label>
            </div>
          )}
        </div>

        {payment?.purchaseOrderId && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-800">
            <Link2 size={15} className="mt-0.5 shrink-0" />
            <span>
              {t("payments.linkedInvoice")}: <span className="font-mono">{payment.purchaseOrderId.slice(0, 8)}</span>
              <span className="mt-1 block text-[11px] text-sky-700">{t("payments.linkedInvoiceHint")}</span>
            </span>
          </div>
        )}

        {formError && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            <AlertCircle size={15} className="shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Company & Payment Method */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="companyBranch" className="block font-medium text-slate-700">{t("ui.companyBranch")}</label>
            <select id="companyBranch"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">{t("ui.theSupplierSDefaultCompany")}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="paymentMethod_4" className="block font-medium text-slate-700">{t("ui.paymentMethod_4")}</label>
            <select id="paymentMethod_4"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            >
              {PAYMENT_METHODS(t).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
              {paymentMethod && !PAYMENT_METHODS(t).some((m) => m.value === paymentMethod) && (
                <option value={paymentMethod}>{paymentMethod}</option>
              )}
            </select>
          </div>
        </div>

        {/* Treasury that pays the voucher */}
        <div className="space-y-1.5">
          <label htmlFor="treasury_2" className="block font-medium text-slate-700">{t("ui.treasury_2")}</label>
          <select id="treasury_2"
            value={treasuryId}
            onChange={(e) => setTreasuryId(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          >
            <option value="">{t("ui.chooseTheTreasury")}</option>
            {treasuries
              .filter(
                (tr) =>
                  !effectiveCompanyId || tr.companyId === effectiveCompanyId || tr.companyId === null,
              )
              .map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name}
                  {tr.isDefault ? ` — ${t("ui.theCompanySDefaultTreasury")}` : ""}
                </option>
              ))}
          </select>
          <p className="text-[11px] text-gray-500">{t("ui.thePaymentIsRecordedAsACash")}</p>
        </div>

        {/* Amount & Date */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="block font-medium text-slate-700">
              {t("ui.amountPaidEgp_2")}
            </label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-bold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="paymentDate_4" className="block font-medium text-slate-700">{t("ui.paymentDate_4")}</label>
            <DateField id="paymentDate_4"
              value={paymentDate}
              onChange={(iso) => setPaymentDate(iso)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
          </div>
        </div>

        {/* Receipt / Doc Number & Notes */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="voucherReceiptChequeNumber" className="block font-medium text-slate-700">{t("ui.voucherReceiptChequeNumber")}</label>
            <input id="voucherReceiptChequeNumber"
              type="text"
              value={docNumber}
              onChange={(e) => setDocNumber(e.target.value)}
              placeholder={t("ui.examplePaymentVoucher104Or")}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="descriptionAndPaymentNotes" className="block font-medium text-slate-700">{t("ui.descriptionAndPaymentNotes")}</label>
            <input id="descriptionAndPaymentNotes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("ui.aPaymentOnAccountSettling")}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col-reverse gap-2.5 pt-3 sm:flex-row sm:items-center sm:justify-between border-t border-gray-200">
          <div>
            {payment && canDelete && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving || deleting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-100 disabled:opacity-60"
              >
                <Trash2 size={15} />
                {t("payments.delete")}
              </button>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={saving || deleting}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
            >
              {t("common.cancel")}
            </button>
            <SubmitButton
              loading={saving || deleting}
              label={payment ? t("payments.saveEdit") : t("ui.confirmAndRecordThePayment")}
              loadingLabel={t("payments.updating")}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              <Save size={16} />
            </SubmitButton>
          </div>
        </div>
      </form>
    </FormModal>
  );
}
