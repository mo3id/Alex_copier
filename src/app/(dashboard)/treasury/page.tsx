"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n/context";
import { usePermissions } from "@/components/PermissionsProvider";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { moneyFormatter } from "@/components/reports/format";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Plus,
  Printer,
  RotateCcw,
  Landmark,
  AlertTriangle,
  X,
} from "lucide-react";

interface TreasuryItem {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: "CASH" | "BANK" | "CUSTODY";
  currency: string;
  openingBalance: number;
  currentBalance: number;
  allowNegative: boolean;
  isDefault: boolean;
  isActive: boolean;
  company?: { id: string; name: string; nameAr: string | null };
  _count?: { transactions: number };
}

interface TreasuryTxItem {
  id: string;
  voucherNumber: string;
  companyId: string;
  treasuryId: string;
  direction: "IN" | "OUT";
  voucherType: "RECEIPT" | "PAYMENT" | "TRANSFER";
  status: "PENDING" | "POSTED" | "CANCELLED";
  amount: number;
  currency: string;
  balanceAfter: number | null;
  transactionDate: string;
  description: string;
  partyType: string;
  reversedTransactionId: string | null;
  treasury?: { id: string; name: string; code: string; type: string; currency: string };
  company?: { id: string; name: string; nameAr: string | null };
  customer?: { id: string; name: string } | null;
  supplier?: { id: string; name: string } | null;
  expenseCategory?: { id: string; name: string } | null;
  createdByUser?: { id: string; name: string } | null;
}

interface SimpleOption {
  id: string;
  name: string;
  companyId?: string;
}

const PARTY_LABELS: Record<string, string> = {
  CUSTOMER: "عميل",
  SUPPLIER: "مورد",
  EXPENSE: "مصروف",
  ENGINEER: "مهندس",
  EMPLOYEE: "موظف",
  SETTLEMENT: "تسوية",
  WORKSHOP: "ورشة",
  OTHER: "أخرى",
};

const TREASURY_TYPE_LABELS: Record<string, string> = {
  CASH: "نقدية",
  BANK: "حساب بنكي",
  CUSTODY: "عهدة",
};

export default function TreasuryPage() {
  const { t, locale } = useI18n();
  const { canAct } = usePermissions();
  const canAdd = canAct("treasury", "add");
  const canEdit = canAct("treasury", "edit");

  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [treasuries, setTreasuries] = useState<TreasuryItem[]>([]);
  const [transactions, setTransactions] = useState<TreasuryTxItem[]>([]);
  const [summary, setSummary] = useState({ totalIn: 0, totalOut: 0, netFlow: 0 });
  const [loading, setLoading] = useState(true);

  // Filters
  const [selectedTreasuryId, setSelectedTreasuryId] = useState("");
  const [voucherTypeFilter, setVoucherTypeFilter] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Reference lists for modals
  const [customers, setCustomers] = useState<SimpleOption[]>([]);
  const [suppliers, setSuppliers] = useState<SimpleOption[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<SimpleOption[]>([]);

  // Modals
  const [voucherModal, setVoucherModal] = useState<null | "RECEIPT" | "PAYMENT">(null);
  const [transferModal, setTransferModal] = useState(false);
  const [addTreasuryModal, setAddTreasuryModal] = useState(false);
  const [printTx, setPrintTx] = useState<TreasuryTxItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Voucher form state
  const [formCompanyId, setFormCompanyId] = useState("");
  const [formTreasuryId, setFormTreasuryId] = useState("");
  const [formPartyType, setFormPartyType] = useState("OTHER");
  const [formCustomerId, setFormCustomerId] = useState("");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formExpenseCategoryId, setFormExpenseCategoryId] = useState("");
  const [formAmount, setFormAmount] = useState("");
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formDescription, setFormDescription] = useState("");

  // Transfer form state
  const [trFromId, setTrFromId] = useState("");
  const [trToId, setTrToId] = useState("");
  const [trAmount, setTrAmount] = useState("");
  const [trDate, setTrDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trDescription, setTrDescription] = useState("");

  // Add treasury form state
  const [newTrName, setNewTrName] = useState("");
  const [newTrCode, setNewTrCode] = useState("");
  const [newTrType, setNewTrType] = useState<"CASH" | "BANK" | "CUSTODY">("CASH");
  const [newTrOpening, setNewTrOpening] = useState("0");
  const [newTrAllowNegative, setNewTrAllowNegative] = useState(true);
  const [newTrIsDefault, setNewTrIsDefault] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/companies").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/customers").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/suppliers").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/expense-categories").then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([comps, custs, supps, cats]) => {
        if (Array.isArray(comps)) setCompanies(comps);
        if (Array.isArray(custs)) setCustomers(custs);
        if (Array.isArray(supps)) setSuppliers(supps);
        if (Array.isArray(cats)) setExpenseCategories(cats);
      })
      .catch(() => {});
  }, []);

  const fetchData = useCallback(async () => {
    try {
      const trParams = new URLSearchParams();
      if (companyId) trParams.set("companyId", companyId);

      const txParams = new URLSearchParams();
      if (companyId) txParams.set("companyId", companyId);
      if (selectedTreasuryId) txParams.set("treasuryId", selectedTreasuryId);
      if (voucherTypeFilter) txParams.set("voucherType", voucherTypeFilter);
      if (search.trim()) txParams.set("search", search.trim());
      if (fromDate) txParams.set("from", fromDate);
      if (toDate) txParams.set("to", toDate);

      const [trRes, txRes] = await Promise.all([
        fetch(`/api/treasury?${trParams.toString()}`),
        fetch(`/api/treasury/transactions?${txParams.toString()}`),
      ]);

      if (trRes.ok) {
        const trData = await trRes.json();
        setTreasuries(Array.isArray(trData) ? trData : []);
      }
      if (txRes.ok) {
        const txData = await txRes.json();
        setTransactions(Array.isArray(txData?.transactions) ? txData.transactions : []);
        setSummary(txData?.summary ?? { totalIn: 0, totalOut: 0, netFlow: 0 });
      }
    } finally {
      setLoading(false);
    }
  }, [companyId, selectedTreasuryId, voucherTypeFilter, search, fromDate, toDate]);

  const { refresh, refreshing } = useAutoRefresh(fetchData, ["treasury", "expenses", "settlements"]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const totalBalance = useMemo(
    () => treasuries.reduce((sum, item) => sum + item.currentBalance, 0),
    [treasuries],
  );

  const formCompanyTreasuries = useMemo(
    () => treasuries.filter((tr) => !formCompanyId || tr.companyId === formCompanyId),
    [treasuries, formCompanyId],
  );

  const selectedFormTreasury = useMemo(
    () => treasuries.find((tr) => tr.id === formTreasuryId) ?? null,
    [treasuries, formTreasuryId],
  );

  const formSuppliers = useMemo(
    () => suppliers.filter((s) => !formCompanyId || s.companyId === formCompanyId),
    [suppliers, formCompanyId],
  );

  const formExpenseCategories = useMemo(
    () => expenseCategories.filter((c) => !formCompanyId || c.companyId === formCompanyId),
    [expenseCategories, formCompanyId],
  );

  const openVoucherModal = (type: "RECEIPT" | "PAYMENT") => {
    const defaultComp = companyId || companies[0]?.id || treasuries[0]?.companyId || "";
    const compTreasuries = treasuries.filter((tr) => tr.companyId === defaultComp);
    const defTr = compTreasuries.find((tr) => tr.isDefault) || compTreasuries[0];
    setFormCompanyId(defaultComp);
    setFormTreasuryId(defTr?.id || "");
    setFormPartyType(type === "RECEIPT" ? "CUSTOMER" : "EXPENSE");
    setFormCustomerId("");
    setFormSupplierId("");
    setFormExpenseCategoryId("");
    setFormAmount("");
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormDescription("");
    setErrorMsg("");
    setVoucherModal(type);
  };

  const openTransferModal = () => {
    const defaultComp = companyId || companies[0]?.id || treasuries[0]?.companyId || "";
    const compTreasuries = treasuries.filter((tr) => tr.companyId === defaultComp);
    setFormCompanyId(defaultComp);
    setTrFromId(compTreasuries[0]?.id || "");
    setTrToId(compTreasuries[1]?.id || "");
    setTrAmount("");
    setTrDate(new Date().toISOString().slice(0, 10));
    setTrDescription("");
    setErrorMsg("");
    setTransferModal(true);
  };

  const openAddTreasuryModal = () => {
    setFormCompanyId(companyId || companies[0]?.id || "");
    setNewTrName("");
    setNewTrCode("");
    setNewTrType("CASH");
    setNewTrOpening("0");
    setNewTrAllowNegative(true);
    setNewTrIsDefault(false);
    setErrorMsg("");
    setAddTreasuryModal(true);
  };

  const handleVoucherSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voucherModal) return;
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: formCompanyId,
          treasuryId: formTreasuryId || undefined,
          voucherType: voucherModal,
          partyType: formPartyType,
          customerId: formPartyType === "CUSTOMER" ? formCustomerId || undefined : undefined,
          supplierId: formPartyType === "SUPPLIER" ? formSupplierId || undefined : undefined,
          expenseCategoryId: formPartyType === "EXPENSE" ? formExpenseCategoryId || undefined : undefined,
          amount: Number(formAmount),
          transactionDate: formDate,
          description: formDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "تعذر حفظ الإذن");
        return;
      }
      setVoucherModal(null);
      await fetchData();
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: formCompanyId,
          voucherType: "TRANSFER",
          fromTreasuryId: trFromId,
          toTreasuryId: trToId,
          amount: Number(trAmount),
          transactionDate: trDate,
          description: trDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "تعذر تنفيذ التحويل");
        return;
      }
      setTransferModal(false);
      await fetchData();
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddTreasury = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: formCompanyId,
          name: newTrName,
          code: newTrCode,
          type: newTrType,
          openingBalance: Number(newTrOpening || 0),
          allowNegative: newTrAllowNegative,
          isDefault: newTrIsDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "تعذر إضافة الخزينة");
        return;
      }
      setAddTreasuryModal(false);
      await fetchData();
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (tx: TreasuryTxItem) => {
    const reason = window.prompt(`سبب عكس الإذن ${tx.voucherNumber} (اختياري):`) ?? "";
    try {
      const res = await fetch(`/api/treasury/transactions/${tx.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reverse", reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "تعذر عكس الإذن");
        return;
      }
      await fetchData();
    } catch {
      alert("حدث خطأ أثناء عكس الإذن");
    }
  };

  const getExport = useCallback(
    () => ({
      headers: [
        t("treasury.voucherNumber"),
        t("treasury.date"),
        t("common.company"),
        t("treasury.type"),
        t("treasury.party"),
        t("treasury.description"),
        t("treasury.amount"),
        t("treasury.balanceAfter"),
      ],
      rows: transactions.map((tx) => [
        tx.voucherNumber,
        tx.transactionDate.slice(0, 10),
        tx.company?.nameAr || tx.company?.name || "",
        tx.direction === "IN" ? "وارد" : "صادر",
        PARTY_LABELS[tx.partyType] || tx.partyType,
        tx.description,
        String(tx.direction === "IN" ? tx.amount : -tx.amount),
        tx.balanceAfter !== null ? String(tx.balanceAfter) : "",
      ]),
    }),
    [transactions, t],
  );

  const amountNum = Number(formAmount || 0);
  const showNegativeWarning =
    voucherModal === "PAYMENT" &&
    selectedFormTreasury &&
    amountNum > 0 &&
    selectedFormTreasury.currentBalance < amountNum;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t("treasury.title")}</h1>
          <p className="text-sm text-slate-500">{t("treasury.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canAdd && (
            <>
              <button
                type="button"
                onClick={() => openVoucherModal("RECEIPT")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                <ArrowDownLeft className="h-4 w-4" />
                {t("treasury.receiptVoucher")}
              </button>
              <button
                type="button"
                onClick={() => openVoucherModal("PAYMENT")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700"
              >
                <ArrowUpRight className="h-4 w-4" />
                {t("treasury.paymentVoucher")}
              </button>
              <button
                type="button"
                onClick={openTransferModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-700"
              >
                <ArrowLeftRight className="h-4 w-4" />
                {t("treasury.transferVoucher")}
              </button>
              <button
                type="button"
                onClick={openAddTreasuryModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" />
                {t("treasury.addTreasury")}
              </button>
            </>
          )}
          <ExportButton filename="treasury-ledger" getExport={getExport} disabled={loading} />
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
        </div>
      </div>

      {/* Company Tabs */}
      {companies.length > 0 && (
        <CompanyTabs
          companies={companies}
          value={companyId}
          onChange={(val) => {
            setCompanyId(val);
            setSelectedTreasuryId("");
          }}
        />
      )}

      {/* KPI Cards */}
      <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-sky-50 p-4 text-sky-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalBalance")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{moneyFormatter(totalBalance, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-emerald-50 p-4 text-emerald-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalIn")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{moneyFormatter(summary.totalIn, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-rose-50 p-4 text-rose-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalOut")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{moneyFormatter(summary.totalOut, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.netFlow")}</div>
          <div className={`mt-1.5 text-xl font-bold sm:text-2xl ${summary.netFlow >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
            {moneyFormatter(summary.netFlow, locale)}
          </div>
        </div>
      </div>

      {/* Treasuries Grid */}
      {treasuries.length > 0 && (
        <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {treasuries.map((tr) => {
            const active = selectedTreasuryId === tr.id;
            return (
              <button
                key={tr.id}
                type="button"
                onClick={() => setSelectedTreasuryId(active ? "" : tr.id)}
                className={`rounded-2xl border p-4 text-start transition shadow-sm ${
                  active
                    ? "border-sky-500 bg-sky-50/60 ring-2 ring-sky-200"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="h-4 w-4 text-sky-600" />
                    <span className="font-bold text-slate-900">{tr.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {tr.isDefault && (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                        افتراضية
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {TREASURY_TYPE_LABELS[tr.type] || tr.type}
                    </span>
                  </div>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {tr.company?.nameAr || tr.company?.name} • {tr.code}
                </div>
                <div className={`mt-2.5 text-lg font-bold ${tr.currentBalance >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                  {moneyFormatter(tr.currentBalance, locale)}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Filters */}
      <div className="no-print flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث برقم الإذن، البيان، العميل أو المورد..."
          className="min-w-56 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
        />
        <select
          value={voucherTypeFilter}
          onChange={(e) => setVoucherTypeFilter(e.target.value)}
          className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm"
        >
          <option value="">كل الحركات</option>
          <option value="RECEIPT">أذون استلام</option>
          <option value="PAYMENT">أذون صرف</option>
          <option value="TRANSFER">تحويلات</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
      </div>

      {/* Ledger Table */}
      <div className="no-print overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex min-h-[260px] items-center justify-center">
            <PrinterLoader size="md" />
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">{t("treasury.noTransactions")}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t("treasury.voucherNumber")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.date")}</th>
                  <th className="px-4 py-3 text-start">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start">الخزينة</th>
                  <th className="px-4 py-3 text-start">{t("treasury.type")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.party")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.description")}</th>
                  <th className="px-4 py-3 text-end">{t("treasury.amount")}</th>
                  <th className="px-4 py-3 text-end">{t("treasury.balanceAfter")}</th>
                  <th className="px-4 py-3 text-center">{t("treasury.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => {
                  const partyName =
                    tx.customer?.name ||
                    tx.supplier?.name ||
                    tx.expenseCategory?.name ||
                    PARTY_LABELS[tx.partyType] ||
                    tx.partyType;
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                        {tx.voucherNumber}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {new Date(tx.transactionDate).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-US")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {tx.company?.nameAr || tx.company?.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{tx.treasury?.name}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            tx.direction === "IN"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-rose-100 text-rose-700"
                          }`}
                        >
                          {tx.voucherType === "TRANSFER"
                            ? "تحويل"
                            : tx.direction === "IN"
                              ? "استلام"
                              : "صرف"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{partyName}</td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-600" title={tx.description}>
                        {tx.description}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-end font-bold ${
                          tx.direction === "IN" ? "text-emerald-700" : "text-rose-600"
                        }`}
                      >
                        {tx.direction === "IN" ? "+" : "-"}
                        {moneyFormatter(tx.amount, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end font-medium text-slate-700">
                        {tx.balanceAfter !== null ? moneyFormatter(tx.balanceAfter, locale) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPrintTx(tx)}
                            title={t("treasury.print")}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Printer className="h-4 w-4" />
                          </button>
                          {canEdit && tx.status === "POSTED" && !tx.reversedTransactionId && (
                            <button
                              type="button"
                              onClick={() => handleReverse(tx)}
                              title={t("treasury.reverse")}
                              className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-50"
                            >
                              <RotateCcw className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Receipt / Payment Modal */}
      {voucherModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">
                {voucherModal === "RECEIPT" ? t("treasury.receiptVoucher") : t("treasury.paymentVoucher")}
              </h2>
              <button type="button" onClick={() => setVoucherModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>
            )}

            <form onSubmit={handleVoucherSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                  <select
                    value={formCompanyId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setFormCompanyId(cid);
                      const compTr = treasuries.filter((tr) => tr.companyId === cid);
                      const def = compTr.find((tr) => tr.isDefault) || compTr[0];
                      setFormTreasuryId(def?.id || "");
                    }}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nameAr || c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الخزينة</label>
                  <select
                    value={formTreasuryId}
                    onChange={(e) => setFormTreasuryId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    {formCompanyTreasuries.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.name} ({moneyFormatter(tr.currentBalance, locale)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedFormTreasury && (
                <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {t("treasury.currentBalance")}:{" "}
                  <span className="font-bold text-slate-900">
                    {moneyFormatter(selectedFormTreasury.currentBalance, locale)}
                  </span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">نوع الجهة</label>
                <select
                  value={formPartyType}
                  onChange={(e) => setFormPartyType(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {voucherModal === "RECEIPT" ? (
                    <>
                      <option value="CUSTOMER">تحصيل من عميل (يخصم من المديونية تلقائياً)</option>
                      <option value="OTHER">إيراد / جهة أخرى</option>
                    </>
                  ) : (
                    <>
                      <option value="EXPENSE">مصروف (يُسجل في المصروفات تلقائياً)</option>
                      <option value="SUPPLIER">دفعة لمورد (يُسجل في مدفوعات الموردين)</option>
                      <option value="CUSTOMER">رد مبلغ لعميل</option>
                      <option value="OTHER">صرف آخر</option>
                    </>
                  )}
                </select>
              </div>

              {formPartyType === "CUSTOMER" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">العميل</label>
                  <select
                    value={formCustomerId}
                    onChange={(e) => setFormCustomerId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="">اختر العميل...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {formPartyType === "SUPPLIER" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">المورد</label>
                  <select
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="">اختر المورد...</option>
                    {formSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {formPartyType === "EXPENSE" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">فئة المصروف</label>
                  <select
                    value={formExpenseCategoryId}
                    onChange={(e) => setFormExpenseCategoryId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="">مصروفات خزينة عامة</option>
                    {formExpenseCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {showNegativeWarning && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t("treasury.negativeWarning")}</span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="أدخل بيان الحركة..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVoucherModal(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-xl px-5 py-2 text-sm font-semibold text-white shadow-sm ${
                    voucherModal === "RECEIPT"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {submitting ? "جاري الحفظ..." : "حفظ وترحيل"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Modal */}
      {transferModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{t("treasury.transferVoucher")}</h2>
              <button type="button" onClick={() => setTransferModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            {errorMsg && <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>}
            <form onSubmit={handleTransferSubmit} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                <select
                  value={formCompanyId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setFormCompanyId(cid);
                    const compTr = treasuries.filter((tr) => tr.companyId === cid);
                    setTrFromId(compTr[0]?.id || "");
                    setTrToId(compTr[1]?.id || "");
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">من خزينة</label>
                <select
                  value={trFromId}
                  onChange={(e) => setTrFromId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {formCompanyTreasuries.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.name} ({moneyFormatter(tr.currentBalance, locale)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">إلى خزينة</label>
                <select
                  value={trToId}
                  onChange={(e) => setTrToId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="">اختر الخزينة...</option>
                  {formCompanyTreasuries
                    .filter((tr) => tr.id !== trFromId)
                    .map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.name} ({moneyFormatter(tr.currentBalance, locale)})
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={trAmount}
                    onChange={(e) => setTrAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <input
                    type="date"
                    required
                    value={trDate}
                    onChange={(e) => setTrDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input
                  type="text"
                  value={trDescription}
                  onChange={(e) => setTrDescription(e.target.value)}
                  placeholder="تحويل نقدية..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? "جاري التحويل..." : "تنفيذ التحويل"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Treasury Modal */}
      {addTreasuryModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{t("treasury.addTreasury")}</h2>
              <button type="button" onClick={() => setAddTreasuryModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            {errorMsg && <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>}
            <form onSubmit={handleAddTreasury} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                <select
                  value={formCompanyId}
                  onChange={(e) => setFormCompanyId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">اسم الخزينة</label>
                <input
                  type="text"
                  required
                  value={newTrName}
                  onChange={(e) => setNewTrName(e.target.value)}
                  placeholder="مثال: خزينة الفرع / حساب البنك الأهلي"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الكود (اختياري)</label>
                  <input
                    type="text"
                    value={newTrCode}
                    onChange={(e) => setNewTrCode(e.target.value)}
                    placeholder="BANK-01"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">النوع</label>
                  <select
                    value={newTrType}
                    onChange={(e) => setNewTrType(e.target.value as "CASH" | "BANK" | "CUSTODY")}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="CASH">خزينة نقدية</option>
                    <option value="BANK">حساب بنكي</option>
                    <option value="CUSTODY">عهدة</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">الرصيد الافتتاحي</label>
                <input
                  type="number"
                  step="0.01"
                  value={newTrOpening}
                  onChange={(e) => setNewTrOpening(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex items-center gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newTrAllowNegative}
                    onChange={(e) => setNewTrAllowNegative(e.target.checked)}
                  />
                  السماح بالرصيد السالب (مرن)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newTrIsDefault}
                    onChange={(e) => setNewTrIsDefault(e.target.checked)}
                  />
                  افتراضية للشركة
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddTreasuryModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? "جاري الحفظ..." : "إضافة"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Voucher Modal */}
      {printTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="no-print mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">معاينة الإذن</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white"
                >
                  <Printer className="h-4 w-4" />
                  طباعة
                </button>
                <button type="button" onClick={() => setPrintTx(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="space-y-3 rounded-xl border border-slate-200 p-5 text-sm">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <div className="text-base font-bold">{printTx.company?.nameAr || printTx.company?.name}</div>
                  <div className="text-xs text-slate-500">{printTx.treasury?.name}</div>
                </div>
                <div className="text-end">
                  <div className="font-bold text-sky-700">
                    {printTx.voucherType === "RECEIPT"
                      ? "إذن استلام نقدية"
                      : printTx.voucherType === "PAYMENT"
                        ? "إذن صرف نقدية"
                        : "إذن تحويل"}
                  </div>
                  <div className="font-mono text-xs text-slate-600">{printTx.voucherNumber}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>التاريخ: {new Date(printTx.transactionDate).toLocaleDateString("ar-EG")}</div>
                <div>
                  الجهة:{" "}
                  {printTx.customer?.name ||
                    printTx.supplier?.name ||
                    printTx.expenseCategory?.name ||
                    PARTY_LABELS[printTx.partyType] ||
                    printTx.partyType}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-xs text-slate-500">المبلغ</div>
                <div className="text-xl font-bold text-slate-900">{moneyFormatter(printTx.amount, locale)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">البيان</div>
                <div className="font-medium text-slate-800">{printTx.description}</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

