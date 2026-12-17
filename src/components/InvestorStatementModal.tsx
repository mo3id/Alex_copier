"use client";

import { printHtmlDocument } from "@/lib/print-document";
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
      return new Date(v).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB");
    } catch {
      return v;
    }
  };

  const handlePrint = () => {
    const html = buildInvestorStatementPrintHtml(
      statement,
      new Date().toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB"),
    );
    void printHtmlDocument(html, t("common.print")).catch(() => toastError(t("common.printFailed")));
  };

  const handleExport = () => {
    exportRowsToXlsx(
      `investor-statement-${statement.investorName.replace(/\s+/g, "_")}`,
      [
        "التاريخ",
        "رقم السند / المرجع",
        "نوع الحركة",
        "البيان والتفاصيل",
        "الخزينة",
        "مدين (منصرف)",
        "دائن (أرباح)",
        "الرصيد التراكمي",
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
      toastError("مبلغ الربح يجب أن يكون أكبر من صفر");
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
        toastError(data?.error || "تعذر تسجيل استحقاق الربح");
        return;
      }
      toastSuccess("تم تسجيل استحقاق الربح في كشف حساب المستثمر بنجاح");
      setShowAddProfit(false);
      setProfitAmount("");
      setProfitNotes("");
      notifyDataChanged(["investors"]);
      onChanged?.();
    } catch {
      toastError("حدث خطأ أثناء تسجيل استحقاق الربح");
    } finally {
      setSavingProfit(false);
    }
  };

  const handleDeleteProfit = async (entry: InvestorStatementEntry) => {
    const confirmed = await confirmAction({
      title: "حذف استحقاق الربح",
      message: `هل أنت متأكد من حذف بند الربح (${entry.label}) بقيمة ${entry.credit.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م؟`,
      confirmLabel: t("common.delete"),
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/investors/${statement.investorId}/profits/${entry.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || "تعذر حذف بند الربح");
        return;
      }
      toastSuccess("تم حذف بند الربح بنجاح");
      notifyDataChanged(["investors"]);
      onChanged?.();
    } catch {
      toastError("حدث خطأ أثناء حذف بند الربح");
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
      title={`كشف حساب المستثمر — ${statement.investorName}`}
      wide
    >
      {/* 4 Summary Cards */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-blue-700 font-medium">
            <span>إجمالي الأرباح (دائن)</span>
            <ArrowUpRight size={14} className="text-blue-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-blue-900">
            {statement.totalProfits.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
          </span>
          <span className="text-[11px] text-blue-600 font-medium">
            {statement.profitsCount} بند ربح مستحق
          </span>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-emerald-700 font-medium">
            <span>الدفعات المصروفة (مدين)</span>
            <ArrowDownLeft size={14} className="text-emerald-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-emerald-900">
            {statement.totalPaid.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
          </span>
          <span className="text-[11px] text-emerald-600 font-medium">
            {statement.paymentsCount} دفعة من الخزينة
          </span>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-amber-700 font-semibold">
            <span>{statement.balance >= 0 ? "صافي المستحق (دائن)" : "دفعة مقدمة"}</span>
            <Receipt size={14} className="text-amber-600" />
          </div>
          <span className="mt-1 block text-lg font-black text-amber-900">
            {Math.abs(statement.balance).toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
          </span>
          <span className="text-[11px] text-amber-700 font-medium">
            {statement.balance > 0 ? "متبقي للمستثمر" : statement.balance < 0 ? "دفعة مقدمة تحت الحساب" : "حساب متزن"}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>آخر دفعة مصروفة</span>
            <CheckCircle2 size={14} className="text-slate-500" />
          </div>
          <span className="mt-1 block text-base font-bold text-slate-800">
            {statement.lastPaymentAmount
              ? `${statement.lastPaymentAmount.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م`
              : "لا توجد"}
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
            الشركة: <b className="text-slate-800">{statement.companyName}</b>
          </span>
        )}
        <span>
          رأس المال: <b className="text-slate-900">{statement.investedAmount.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م</b>
        </span>
        <span>
          الربح الشهري: <b className="text-emerald-700">{statement.monthlyProfit.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م</b>
        </span>
        {statement.ownershipPct != null && (
          <span>
            نسبة الملكية: <b className="text-slate-900">{statement.ownershipPct}%</b>
          </span>
        )}
        {statement.totalCapitalDeposited > 0 && (
          <span>
            إيداعات الخزينة: <b className="text-purple-700">{statement.totalCapitalDeposited.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م</b>
          </span>
        )}
      </div>

      {/* The two numbers answer different questions: the registered capital is
          what the ownership share is based on, the deposits are what actually
          came into the treasury. A voucher names the investor and moves the
          second, so say that instead of leaving the gap unexplained. */}
      {statement.totalCapitalDeposited > 0 && Math.abs(statement.totalCapitalDeposited - statement.investedAmount) > 0.005 && (
        <p className="mb-3 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs leading-5 text-purple-800">
          «إيداعات الخزينة» هي المبالغ اللي دخلت الخزينة باسم المستثمر، و«رأس المال» هو المبلغ المسجّل اللي نسبة الملكية محسوبة عليه.
          السند اللي بيتسجل من الخزينة يزوّد الإيداعات ومش بيغيّر رأس المال المسجّل.
        </p>
      )}

      {/* Actions Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <FileText size={15} className="text-slate-700" />
          سجل الأرباح والدفعات ({statement.entries.length} حركة)
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAdd && onRecordPayment && (
            <button
              type="button"
              onClick={onRecordPayment}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 shadow-xs"
            >
              <Wallet size={14} />
              صرف دفعة أرباح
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
              إضافة توزيع ربح
            </button>
          )}
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-700 shadow-xs"
          >
            <Printer size={14} />
            طباعة كشف الحساب
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
          >
            <Download size={14} />
            تصدير (Excel)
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
            <span className="font-bold text-blue-900">تسجيل توزيع ربح مستحق للمستثمر</span>
            <span className="text-[11px] text-blue-700">
              تسجيل ربح لشهر يحل محل الربح الشهري التلقائي لنفس الشهر دون تكرار.
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              placeholder="مبلغ الربح (ج.م)"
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
              placeholder="ملاحظات / البيان (اختياري)"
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
              إلغاء
            </button>
            <button
              type="submit"
              disabled={savingProfit}
              className="rounded-lg bg-blue-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {savingProfit ? "جاري الحفظ..." : "حفظ الربح المستحق"}
            </button>
          </div>
        </form>
      )}

      {/* Statement Ledger Table */}
      {statement.entries.length === 0 ? (
        <div className="py-12 text-center text-sm text-gray-400">
          لا توجد أرباح أو دفعات مسجلة لهذا المستثمر حتى الآن.
        </div>
      ) : (
        <div className="max-h-[52vh] overflow-auto rounded-xl border border-gray-200 shadow-xs">
          <table className="w-full min-w-[740px] text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 text-slate-800 border-b border-gray-200">
              <tr>
                <th className="px-3 py-3 text-start font-bold">التاريخ</th>
                <th className="px-3 py-3 text-center font-bold">رقم السند / المرجع</th>
                <th className="px-3 py-3 text-start font-bold">النوع</th>
                <th className="px-3 py-3 text-start font-bold">البيان والتفاصيل</th>
                <th className="px-3 py-3 text-end font-bold text-emerald-700">مدين (منصرف)</th>
                <th className="px-3 py-3 text-end font-bold text-blue-700">دائن (أرباح)</th>
                <th className="px-3 py-3 text-end font-bold text-amber-800">الرصيد التراكمي</th>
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
                    {e.debit > 0 ? `${e.debit.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-bold text-blue-700">
                    {e.credit > 0 ? `${e.credit.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-black text-amber-800">
                    {e.runningBalance.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
                  </td>
                  {showActions && (
                    <td className="whitespace-nowrap px-2 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {e.kind === "PAYMENT" && e.editable && canEdit && onEditPayment && (
                          <button
                            type="button"
                            onClick={() => onEditPayment(e)}
                            className="rounded-md border border-blue-200 bg-blue-50 p-1.5 text-blue-700 transition hover:bg-blue-100"
                            title="تعديل الدفعة"
                          >
                            <Pencil size={13} />
                          </button>
                        )}
                        {e.kind === "PAYMENT" && e.deletable && canDelete && onDeletePayment && (
                          <button
                            type="button"
                            onClick={() => onDeletePayment(e)}
                            className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                            title="حذف وعكس الدفعة"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                        {e.kind === "PROFIT" && e.deletable && !e.isAutoMonthly && canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteProfit(e)}
                            className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                            title="حذف بند الربح"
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
                  الإجمالي العام ({statement.entries.length} حركة)
                </td>
                <td className="px-3 py-2.5 text-end text-emerald-800">
                  {statement.totalPaid.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
                </td>
                <td className="px-3 py-2.5 text-end text-blue-800">
                  {statement.totalProfits.toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م
                </td>
                <td className="px-3 py-2.5 text-end font-black text-amber-900">
                  {Math.abs(statement.balance).toLocaleString("ar-EG").replace(/\u061C/g, "")} ج.م{statement.balance < 0 ? " (دفعة مقدمة)" : ""}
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
