"use client";

import { printHtmlDocument } from "@/lib/print-document";
import type { PrintCompany } from "@/lib/print-layout";
import { useState } from "react";
import {
  Printer,
  Download,
  Wallet,
  FileText,
  CheckCircle2,
  ArrowDownLeft,
  ArrowUpRight,
  Receipt,
  Pencil,
  Trash2,
  Plus,
} from "lucide-react";
import FormModal from "@/components/FormModal";
import { useConfirm, useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { exportRowsToXlsx } from "@/lib/xlsx";
import { notifyDataChanged } from "@/lib/data-events";
import { formatEgyptDateISO } from "@/lib/datetime";
import {
  buildInvestorStatementPrintHtml,
  type InvestorStatement,
  type InvestorStatementEntry,
} from "@/lib/investor-statement";

interface Props {
  open: boolean;
  onClose: () => void;
  statement: InvestorStatement | null;
  /** The company's own record, for the printed header. */
  company?: PrintCompany | null;
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  onRecordPayment?: () => void;
  onEditPayment?: (entry: InvestorStatementEntry) => void;
  onDeletePayment?: (entry: InvestorStatementEntry) => void;
  onChanged?: () => void;
}

export default function InvestorStatementModal({
  open,
  onClose,
  statement,
  canAdd = false,
  canEdit = false,
  canDelete = false,
  onRecordPayment,
  onEditPayment,
  onDeletePayment,
  onChanged,
  company,
}: Props) {
  const { t, locale } = useI18n();
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();

  const [showAddProfit, setShowAddProfit] = useState(false);
  const [profitAmount, setProfitAmount] = useState("");
  const [profitDate, setProfitDate] = useState(() => formatEgyptDateISO(new Date()));
  const [profitNotes, setProfitNotes] = useState("");
  const [savingProfit, setSavingProfit] = useState(false);

  if (!open || !statement) return null;

  const showActions = canEdit || canDelete;

  const dateFmt = (v: string) => {
    try {
      return new Date(v).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB");
    } catch {
      return v;
    }
  };

  const handlePrint = () => {
    const html = buildInvestorStatementPrintHtml(
      statement,
      company ?? null,
      new Date().toISOString(),
      locale,
    );
    void printHtmlDocument(html, t("common.print")).catch(() => toastError(t("common.printFailed")));
  };

  const handleExport = () => {
    exportRowsToXlsx(
      `investor-statement-${statement.investorName.replace(/\s+/g, "_")}`,
      [
        t("ui.date"),
        t("ui.voucherReferenceNumber"),
        t("ui.movementType"),
        t("ui.descriptionAndDetails"),
        t("ui.treasury"),
        t("ui.debitPaidOut"),
        t("ui.creditProfits"),
        t("ui.runningBalance"),
      ],
      statement.entries.map((e) => [
        e.date.split("T")[0],
        e.docNumber || "—",
        e.docType,
        e.label,
        e.treasuryName || "—",
        String(e.debit || 0),
        String(e.credit || 0),
        String(e.runningBalance || 0),
      ]),
      { columnTypes: ["date", "text", "text", "text", "text", "number", "number", "number"] },
    );
  };

  const handleSaveCustomProfit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfit) return;
    const amt = Number(profitAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toastError(t("ui.theProfitAmountMustBe"));
      return;
    }
    setSavingProfit(true);
    try {
      const res = await fetch(`/api/investors/${statement.investorId}/profits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amt,
          profitDate: profitDate || undefined,
          notes: profitNotes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || t("ui.couldNotRecordTheProfit"));
        return;
      }
      toastSuccess(t("ui.theProfitAccrualWasRecorded"));
      setShowAddProfit(false);
      setProfitAmount("");
      setProfitNotes("");
      notifyDataChanged(["investors"]);
      onChanged?.();
    } catch {
      toastError(t("ui.anErrorOccurredWhileRecording_2"));
    } finally {
      setSavingProfit(false);
    }
  };

  const handleDeleteProfit = async (entry: InvestorStatementEntry) => {
    const confirmed = await confirmAction({
      title: t("ui.deleteTheProfitAccrual"),
      message: t("ui.areYouSureYouWant_14", { p1: entry.label, p2: entry.credit.toLocaleString("en-US").replace(/\u061C/g, "") }),
      confirmLabel: t("common.delete"),
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/investors/${statement.investorId}/profits/${entry.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || t("ui.couldNotDeleteTheProfit"));
        return;
      }
      toastSuccess(t("ui.theProfitItemWasDeleted"));
      notifyDataChanged(["investors"]);
      onChanged?.();
    } catch {
      toastError(t("ui.anErrorOccurredWhileDeleting_3"));
    }
  };

  const badgeColor = (entry: InvestorStatementEntry) => {
    if (entry.kind === "PAYMENT") return "bg-emerald-100 text-emerald-800 border-emerald-200";
    if (entry.kind === "CAPITAL_IN") return "bg-purple-100 text-purple-800 border-purple-200";
    return "bg-blue-100 text-blue-800 border-blue-200";
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={t("ui.investorStatementP1", { p1: statement.investorName })}
      wide
    >
      {/* 4 Summary Cards */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-blue-700 font-medium">
            <span>{t("ui.totalProfitsCredit")}</span>
            <ArrowUpRight size={14} className="text-blue-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-blue-900">
            {t("ui.p1Egp_2", { p1: statement.totalProfits.toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-blue-600 font-medium">
            {t("ui.p1ProfitItemsDue", { p1: statement.profitsCount })}
          </span>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-emerald-700 font-medium">
            <span>{t("ui.paymentsMadeDebit")}</span>
            <ArrowDownLeft size={14} className="text-emerald-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-emerald-900">
            {t("ui.p1Egp_2", { p1: statement.totalPaid.toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-emerald-600 font-medium">
            {t("ui.p1PaymentsFromTheTreasury", { p1: statement.paymentsCount })}
          </span>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-amber-700 font-semibold">
            <span>{statement.balance >= 0 ? t("ui.netDueCredit") : t("ui.downPayment")}</span>
            <Receipt size={14} className="text-amber-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-amber-900">
            {t("ui.p1Egp_2", { p1: Math.abs(statement.balance).toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-amber-700 font-medium">
            {statement.balance > 0 ? t("ui.remainingToTheInvestor") : statement.balance < 0 ? t("ui.aDownPaymentOnAccount") : t("ui.balancedAccount")}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>{t("ui.lastPaymentMade")}</span>
            <CheckCircle2 size={14} className="text-slate-500" />
          </div>
          <span className="mt-1 block text-base font-bold text-slate-800">
            {statement.lastPaymentAmount
              ? t("ui.p1Egp", { p1: statement.lastPaymentAmount.toLocaleString("en-US").replace(/\u061C/g, "") })
              : t("ui.none")}
          </span>
          <span className="text-[11px] text-slate-500 font-mono">
            {statement.lastPaymentDate || "—"}
          </span>
        </div>
      </div>

      {/* Capital & Meta strip */}
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs text-slate-600">
        {statement.companyName && (
          <span>
            {t("ui.company_4")} <b className="text-slate-800">{statement.companyName}</b>
          </span>
        )}
        <span>
          {t("ui.capital")} <b className="text-slate-900">{t("ui.p1Egp_2", { p1: statement.investedAmount.toLocaleString("en-US").replace(/\u061C/g, "") })}</b>
        </span>
        <span>
          {t("ui.monthlyProfit_2")} <b className="text-emerald-700">{t("ui.p1Egp_2", { p1: statement.monthlyProfit.toLocaleString("en-US").replace(/\u061C/g, "") })}</b>
        </span>
        {statement.month.entitlement > 0 && (
          <>
            <span>
              {t("ui.monthEntitlement")}{" "}
              <b className="text-emerald-700">
                {t("ui.p1Egp_2", { p1: statement.month.entitlement.toLocaleString("en-US").replace(/\u061C/g, "") })}
              </b>
            </span>
            <span>
              {t("ui.monthCarriedOver")}{" "}
              <b className="text-amber-700">
                {t("ui.p1Egp_2", { p1: statement.month.carriedOver.toLocaleString("en-US").replace(/\u061C/g, "") })}
              </b>
            </span>
            <span>
              {t("ui.monthTotalDue")}{" "}
              <b className="text-sky-800">
                {t("ui.p1Egp_2", { p1: statement.month.totalDue.toLocaleString("en-US").replace(/\u061C/g, "") })}
              </b>
            </span>
            <span>
              {t("ui.monthPaid")}{" "}
              <b className="text-slate-900">
                {t("ui.p1Egp_2", { p1: statement.month.paid.toLocaleString("en-US").replace(/\u061C/g, "") })}
              </b>
            </span>
            <span>
              {t("ui.monthRemaining")}{" "}
              <b className={statement.month.remaining >= 0 ? "text-emerald-700" : "text-rose-700"}>
                {t("ui.p1Egp_2", { p1: statement.month.remaining.toLocaleString("en-US").replace(/\u061C/g, "") })}
              </b>
            </span>
          </>
        )}
        {statement.totalCapitalDeposited > 0 && (
          <span>
            {t("ui.treasuryDeposits")} <b className="text-purple-700">{t("ui.p1Egp_2", { p1: statement.totalCapitalDeposited.toLocaleString("en-US").replace(/\u061C/g, "") })}</b>
          </span>
        )}
      </div>

      {/* The two numbers answer different questions: the registered capital is
          what the investor put in, the deposits are what actually came into the
          treasury. A voucher names the investor and moves the
          second, so say that instead of leaving the gap unexplained. */}
      {statement.totalCapitalDeposited > 0 && Math.abs(statement.totalCapitalDeposited - statement.investedAmount) > 0.005 && (
        <p className="mb-3 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs leading-5 text-purple-800">
          {t("ui.treasuryDepositsAreTheAmounts")}
        </p>
      )}

      {/* Actions Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <FileText size={15} className="text-slate-700" />
          {t("ui.profitAndPaymentHistoryP1", { p1: statement.entries.length })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAdd && onRecordPayment && (
            <button
              type="button"
              onClick={onRecordPayment}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 shadow-xs"
            >
              <Wallet size={14} />
              {t("ui.payAProfitShare")}
            </button>
          )}
          {canAdd && (
            <button
              type="button"
              onClick={() => {
                setProfitAmount(statement.monthlyProfit > 0 ? String(statement.monthlyProfit) : "");
                setShowAddProfit((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
            >
              <Plus size={14} />
              {t("ui.addAProfitDistribution")}
            </button>
          )}
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-700 shadow-xs"
          >
            <Printer size={14} />
            {t("ui.printTheStatement")}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
          >
            <Download size={14} />
            {t("ui.exportExcel")}
          </button>
        </div>
      </div>

      {/* Inline Add Custom Profit Form */}
      {showAddProfit && (
        <form noValidate
          onSubmit={handleSaveCustomProfit}
          className="mb-4 rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-blue-900">{t("ui.recordAProfitDistributionDue")}</span>
            <span className="text-[11px] text-blue-700">
              {t("ui.recordingAProfitForA")}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              placeholder={t("ui.profitAmountEgp")}
              value={profitAmount}
              onChange={(e) => setProfitAmount(e.target.value)}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-bold"
            />
            <input
              type="date"
              required
              value={profitDate}
              onChange={(e) => setProfitDate(e.target.value)}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              placeholder={t("ui.notesDescriptionOptional_2")}
              value={profitNotes}
              onChange={(e) => setProfitNotes(e.target.value)}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddProfit(false)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="submit"
              disabled={savingProfit}
              className="rounded-lg bg-blue-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {savingProfit ? t("ui.saving") : t("ui.saveTheProfitDue")}
            </button>
          </div>
        </form>
      )}

      {/* Statement Ledger Table */}
      {statement.entries.length === 0 ? (
        <div className="py-12 text-center text-sm text-gray-400">
          {t("ui.noProfitsOrPaymentsAre")}
        </div>
      ) : (
        <div className="max-h-[52vh] overflow-auto rounded-xl border border-gray-200 shadow-xs">
          <table className="w-full min-w-[740px] text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 text-slate-800 border-b border-gray-200">
              <tr>
                <th className="px-3 py-3 text-start font-bold">{t("ui.date")}</th>
                <th className="px-3 py-3 text-center font-bold">{t("ui.voucherReferenceNumber")}</th>
                <th className="px-3 py-3 text-start font-bold">{t("ui.type")}</th>
                <th className="px-3 py-3 text-start font-bold">{t("ui.descriptionAndDetails")}</th>
                <th className="px-3 py-3 text-end font-bold text-emerald-700">{t("ui.debitPaidOut")}</th>
                <th className="px-3 py-3 text-end font-bold text-blue-700">{t("ui.creditProfits")}</th>
                <th className="px-3 py-3 text-end font-bold text-amber-800">{t("ui.runningBalance")}</th>
                {showActions && <th className="px-3 py-3 text-center font-bold">{t("common.actions")}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {statement.entries.map((e, idx) => (
                <tr key={`${e.id}-${idx}`} className="hover:bg-slate-50/80 transition">
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">
                    {dateFmt(e.date)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-center font-bold font-mono text-slate-900">
                    {e.docNumber || "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeColor(e)}`}
                    >
                      {e.docType}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 max-w-xs">
                    <span>{e.label}</span>
                    {e.treasuryName && (
                      <span className="ms-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {e.treasuryName}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-bold text-emerald-700">
                    {e.debit > 0 ? t("ui.p1Egp", { p1: e.debit.toLocaleString("en-US").replace(/\u061C/g, "") }) : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-bold text-blue-700">
                    {e.credit > 0 ? t("ui.p1Egp", { p1: e.credit.toLocaleString("en-US").replace(/\u061C/g, "") }) : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-black text-amber-800">
                    {t("ui.p1Egp_2", { p1: e.runningBalance.toLocaleString("en-US").replace(/\u061C/g, "") })}
                  </td>
                  {showActions && (
                    <td className="whitespace-nowrap px-2 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {e.kind === "PAYMENT" && e.editable && canEdit && onEditPayment && (
                          <button
                            type="button"
                            onClick={() => onEditPayment(e)}
                            className="rounded-md border border-blue-200 bg-blue-50 p-1.5 text-blue-700 transition hover:bg-blue-100"
                            title={t("ui.editThePayment")}
                          >
                            <Pencil size={13} />
                          </button>
                        )}
                        {e.kind === "PAYMENT" && e.deletable && canDelete && onDeletePayment && (
                          <button
                            type="button"
                            onClick={() => onDeletePayment(e)}
                            className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                            title={t("ui.deleteAndReverseThePayment")}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                        {e.kind === "PROFIT" && e.deletable && !e.isAutoMonthly && canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteProfit(e)}
                            className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                            title={t("ui.deleteTheProfitItem")}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
              <tr>
                <td colSpan={4} className="px-3 py-2.5 text-start">
                  {t("ui.grandTotalP1Movements", { p1: statement.entries.length })}
                </td>
                <td className="px-3 py-2.5 text-end text-emerald-800">
                  {t("ui.p1Egp_2", { p1: statement.totalPaid.toLocaleString("en-US").replace(/\u061C/g, "") })}
                </td>
                <td className="px-3 py-2.5 text-end text-blue-800">
                  {t("ui.p1Egp_2", { p1: statement.totalProfits.toLocaleString("en-US").replace(/\u061C/g, "") })}
                </td>
                <td className="px-3 py-2.5 text-end font-black text-amber-900">
                  {t("ui.p1Egp_2", { p1: Math.abs(statement.balance).toLocaleString("en-US").replace(/\u061C/g, "") })}{statement.balance < 0 ? t("ui.downPayment_2") : ""}
                </td>
                {showActions && <td className="px-2 py-2.5" />}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </FormModal>
  );
}
