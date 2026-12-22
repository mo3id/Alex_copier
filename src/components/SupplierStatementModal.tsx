"use client";

import { useState } from "react";
import { Printer, Download, Receipt, Package, FileText, CheckCircle2, ArrowDownLeft, ArrowUpRight, Wallet, Pencil, Trash2, Link2 } from "lucide-react";
import { useI18n } from "@/i18n/context";
import FormModal from "@/components/FormModal";
import { useToast } from "@/components/UIProvider";
import { printHtmlDocument } from "@/lib/print-document";
import type { PrintCompany } from "@/lib/print-layout";
import { exportRowsToXlsx } from "@/lib/xlsx";
import {
  buildSupplierStatement,
  buildSupplierStatementPrintHtml,
  type PurchaseOrderLite,
  type PurchaseReturnLite,
  type SupplierPaymentLite,
} from "@/lib/supplier-statement";
import { getJumlaSupplierInvoices } from "@/lib/jumla-suppliers-ledger";

interface Props {
  open: boolean;
  onClose: () => void;
  supplierName: string;
  supplierId: string;
  companyName?: string;
  /** The company's own record, for the printed header. */
  company?: PrintCompany | null;
  orders: PurchaseOrderLite[];
  returns: PurchaseReturnLite[];
  payments?: SupplierPaymentLite[];
  /** The supplier's opening balance from his ledger row (positive = we owe him). */
  openingBalance?: number;
  onRecordPayment?: (supplierId: string) => void;
  onEditPayment?: (payment: SupplierPaymentLite) => void;
  onDeletePayment?: (payment: SupplierPaymentLite) => void;
}

export default function SupplierStatementModal({
  open,
  onClose,
  supplierName,
  supplierId,
  companyName,
  company,
  orders,
  returns,
  payments,
  openingBalance,
  onRecordPayment,
  onEditPayment,
  onDeletePayment,
}: Props) {
  const { t, locale } = useI18n();
  const { error: toastError } = useToast();
  const [activeTab, setActiveTab] = useState<"ledger" | "invoices">("ledger");

  if (!open) return null;

  const statement = buildSupplierStatement(supplierId, orders, returns, supplierName, payments, locale, Number(openingBalance ?? 0));
  const invoiceDetails = getJumlaSupplierInvoices(supplierName);
  const paymentById = new Map((statement.payments || []).map((p) => [p.id, p]));
  const showActions = Boolean(onEditPayment || onDeletePayment);

  const dateFmt = (v: string) => {
    try {
      if (v.includes("/")) return v;
      return new Date(v).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB");
    } catch {
      return v;
    }
  };

  const handlePrint = () => {
    const html = buildSupplierStatementPrintHtml(
      supplierName,
      company ?? (companyName ? { name: companyName } : null),
      statement,
      new Date().toISOString(),
      locale,
    );
    // A hidden frame prints without a popup and leaves no empty tab behind.
    void printHtmlDocument(html, t("common.print")).catch(() => toastError(t("common.printFailed")));
  };

  const handleExport = () => {
    exportRowsToXlsx(`supplier-statement-${supplierName.replace(/\s+/g, "_")}`, [
      t("ui.date"),
      t("ui.documentNumber"),
      t("ui.movementType"),
      t("ui.descriptionAndDetails"),
      t("ui.debitPaid"),
      t("ui.creditDue"),
      t("ui.runningBalance"),
    ], statement.entries.map((e) => [
      e.date.split("T")[0],
      e.docNumber || "—",
      e.docType || (e.kind === "PURCHASE" ? t("ui.purchaseInvoice_3") : t("ui.return")),
      e.label,
      String(e.debit || 0),
      String(e.credit || 0),
      String(e.runningBalance || 0),
    ]), { columnTypes: ["date", "text", "text", "text", "number", "number", "number"] });
  };

  const badgeColor = (docType?: string, debit = 0) => {
    if (debit > 0 || docType === "كاش" || docType === "صرف نقدية") {
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    }
    if (docType === "استلام نقدية") {
      return "bg-purple-100 text-purple-800 border-purple-200";
    }
    if (docType === "رصيد افتتاحي موردين") {
      return "bg-amber-100 text-amber-800 border-amber-200";
    }
    return "bg-blue-100 text-blue-800 border-blue-200";
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={t("ui.supplierStatementP1P2", { p1: supplierName, p2: statement.code ? t("ui.codeP1_3", { p1: statement.code }) : "" })}
      wide
    >
      {/* 4 Summary Cards */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-blue-700 font-medium">
            <span>{t("ui.totalInvoicesCredit")}</span>
            <ArrowUpRight size={14} className="text-blue-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-blue-900">
            {t("ui.p1Egp_2", { p1: statement.totalPurchases.toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-blue-600 font-medium">
            {t("ui.p1InvoicesAndDocuments", { p1: statement.ordersCount })}
          </span>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-emerald-700 font-medium">
            <span>{t("ui.paidInCashAndPayments")}</span>
            <ArrowDownLeft size={14} className="text-emerald-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-emerald-900">
            {t("ui.p1Egp_2", { p1: statement.totalPaid.toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-emerald-600 font-medium">{t("ui.paymentsAndCashPaidOut")}</span>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-amber-700 font-semibold">
            <span>{t("ui.netDueCredit")}</span>
            <Receipt size={14} className="text-amber-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-amber-900">
            {t("ui.p1Egp_2", { p1: statement.balance.toLocaleString("en-US").replace(/\u061C/g, "") })}
          </span>
          <span className="text-[11px] text-amber-700 font-medium">{t("ui.outstandingBalanceWithTheSupplier")}</span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>{t("ui.lastPaymentMade_2")}</span>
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

      {/* Tabs and Actions bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
        <div className="flex gap-1.5">
          <button
            onClick={() => setActiveTab("ledger")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "ledger"
                ? "bg-slate-900 text-white shadow-xs"
                : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
            }`}
          >
            <FileText size={14} />
            {t("ui.statementAndBalanceMovementsP1", { p1: statement.entries.length })}
          </button>
          {invoiceDetails.length > 0 && (
            <button
              onClick={() => setActiveTab("invoices")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "invoices"
                  ? "bg-sky-600 text-white shadow-xs"
                  : "border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
              }`}
            >
              <Package size={14} />
              {t("ui.purchaseInvoiceItemDetailsP1", { p1: invoiceDetails.length })}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRecordPayment && (
            <button
              onClick={() => onRecordPayment(supplierId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 shadow-xs"
            >
              <Wallet size={14} />
              {t("ui.recordAPayment")}
            </button>
          )}
          <button
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-700 shadow-xs"
          >
            <Printer size={14} />
            {t("ui.printTheStatement")}
          </button>
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
          >
            <Download size={14} />
            {t("ui.exportTheStatementExcel")}
          </button>
        </div>
      </div>

      {/* TAB 1: Complete 7-Column Accounting Ledger */}
      {activeTab === "ledger" && (
        <>
          {statement.entries.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400">
              {t("common.noData")}
            </div>
          ) : (
            <div className="max-h-[55vh] overflow-auto rounded-xl border border-gray-200 shadow-xs">
              <table className="w-full min-w-[700px] text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-800 border-b border-gray-200">
                  <tr>
                    <th className="px-3 py-3 text-start font-bold">{t("ui.date")}</th>
                    <th className="px-3 py-3 text-center font-bold">{t("ui.documentNumber")}</th>
                    <th className="px-3 py-3 text-start font-bold">{t("ui.movementType")}</th>
                    <th className="px-3 py-3 text-start font-bold">{t("ui.descriptionAndNotes")}</th>
                    <th className="px-3 py-3 text-end font-bold text-emerald-700">{t("ui.debitPaid")}</th>
                    <th className="px-3 py-3 text-end font-bold text-blue-700">{t("ui.creditDue")}</th>
                    <th className="px-3 py-3 text-end font-bold text-amber-800">{t("ui.runningBalance")}</th>
                    {showActions && <th className="px-3 py-3 text-center font-bold">{t("common.actions")}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {statement.entries.map((e, idx) => {
                    const payment = paymentById.get(e.id);
                    const canEdit = Boolean(payment && onEditPayment);
                    const canDelete = Boolean(payment && onDeletePayment);
                    return (
                      <tr key={`${e.id}-${idx}`} className="hover:bg-slate-50/80 transition">
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">
                          {dateFmt(e.date)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center font-bold font-mono text-slate-900">
                          {e.docNumber || "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeColor(
                              e.docType,
                              e.debit,
                            )}`}
                          >
                            {e.docType || (e.kind === "PURCHASE" ? t("ui.purchaseInvoice_3") : t("ui.return"))}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 max-w-xs">
                          <span>{e.label}</span>
                          {payment?.purchaseOrderId && (
                            <span
                              className="ms-1 inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 align-middle"
                              title={`${t("payments.linkedInvoice")}: ${payment.purchaseOrderId}`}
                            >
                              <Link2 size={10} />
                              {t("payments.linked")}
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
                            {payment && (canEdit || canDelete) && (
                              <div className="flex items-center justify-center gap-1">
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => onEditPayment?.(payment)}
                                    className="rounded-md border border-blue-200 bg-blue-50 p-1.5 text-blue-700 transition hover:bg-blue-100"
                                    title={t("payments.edit")}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => onDeletePayment?.(payment)}
                                    className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                                    title={t("payments.delete")}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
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
                      {t("ui.p1Egp_2", { p1: statement.totalPurchases.toLocaleString("en-US").replace(/\u061C/g, "") })}
                    </td>
                    <td className="px-3 py-2.5 text-end font-black text-amber-900">
                      {t("ui.p1Egp_2", { p1: statement.balance.toLocaleString("en-US").replace(/\u061C/g, "") })}
                    </td>
                    {showActions && <td className="px-2 py-2.5" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}

      {/* TAB 2: Invoices Breakdown & Machine Lines */}
      {activeTab === "invoices" && (
        <div className="space-y-4 max-h-[55vh] overflow-auto">
          {invoiceDetails.map((inv) => (
            <div key={inv.invoiceNumber} className="rounded-xl border border-sky-200 bg-white p-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-sky-100 pb-3 gap-2">
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {t("ui.invoiceNumberP1P2", { p1: inv.invoiceNumber, p2: inv.supplierName })}
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {t("ui.dateP1P2", { p1: inv.date, p2: inv.branch ? `| ${inv.branch}` : "" })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700">
                    {t("ui.totalP1Egp", { p1: inv.total.toLocaleString("en-US").replace(/\u061C/g, "") })}
                  </span>
                  {inv.discount > 0 && (
                    <span className="rounded-md bg-red-50 px-2 py-1 font-medium text-red-700 border border-red-200">
                      {t("ui.discountP1Egp", { p1: inv.discount.toLocaleString("en-US").replace(/\u061C/g, "") })}
                    </span>
                  )}
                  <span className="rounded-md bg-emerald-50 px-2 py-1 font-bold text-emerald-800 border border-emerald-200">
                    {t("ui.paidInCashP1Egp", { p1: inv.cashPaid.toLocaleString("en-US").replace(/\u061C/g, "") })}
                  </span>
                  <span className="rounded-md bg-amber-100 px-2.5 py-1 font-black text-amber-900">
                    {t("ui.creditRemainingP1Egp", { p1: inv.remainingDue.toLocaleString("en-US").replace(/\u061C/g, "") })}
                  </span>
                </div>
              </div>

              {inv.notes && (
                <p className="mt-2 text-xs text-sky-800 bg-sky-50/60 p-2 rounded-lg">
                  {inv.notes}
                </p>
              )}

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-start text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 border-b border-gray-200">
                      <th className="py-2 px-2 text-center w-8">{t("ui.no")}</th>
                      <th className="py-2 px-2 text-start font-semibold">{t("ui.itemCode")}</th>
                      <th className="py-2 px-2 text-start font-semibold">{t("ui.itemModelName")}</th>
                      <th className="py-2 px-2 text-center font-semibold">{t("ui.quantity")}</th>
                      <th className="py-2 px-2 text-end font-semibold">{t("ui.unitPrice")}</th>
                      <th className="py-2 px-2 text-end font-semibold">{t("ui.net")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {inv.items.map((item) => (
                      <tr key={item.index} className="hover:bg-slate-50/50">
                        <td className="py-2 px-2 text-center font-mono text-gray-400">{item.index}</td>
                        <td className="py-2 px-2 font-mono text-gray-600">{item.code}</td>
                        <td className="py-2 px-2 font-bold text-slate-800">{item.name}</td>
                        <td className="py-2 px-2 text-center font-semibold text-slate-700">{item.quantity}</td>
                        <td className="py-2 px-2 text-end text-slate-600">
                          {t("ui.p1Egp_2", { p1: item.unitPrice.toLocaleString("en-US").replace(/\u061C/g, "") })}
                        </td>
                        <td className="py-2 px-2 text-end font-bold text-slate-900">
                          {t("ui.p1Egp_2", { p1: item.total.toLocaleString("en-US").replace(/\u061C/g, "") })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </FormModal>
  );
}
