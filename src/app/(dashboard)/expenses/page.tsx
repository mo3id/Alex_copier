"use client";

import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import { localizeJournalDescription } from "@/lib/journal-description";
import { successMessage } from "@/lib/success-message";
import { useCallback, useEffect, useRef, useState } from "react";
import { newClientRequestId } from "@/lib/client-request-id";
import { signOut } from "next-auth/react";
import { useI18n } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import { Eye, Pencil, Plus, Printer, Receipt, Save, Tags, CalendarDays, Wallet, Trash2, X } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import PrinterLoader from "@/components/PrinterLoader";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { usePermissions } from "@/components/PermissionsProvider";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import SelectWithAdd from "@/components/SelectWithAdd";
import StatsCards from "@/components/StatsCards";
import SubmitButton from "@/components/SubmitButton";
import { DateOnlyCell } from "@/components/DateOnlyCell";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import { apiErrorMessage, fill } from "@/lib/api-client";
import { apiFetch } from "@/lib/fetch-client";
import { useRouter } from "next/navigation";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { formatEgyptDateISO } from "@/lib/datetime";
import { formatNumberAr, formatNumberByLocale } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import DateField from "@/components/DateField";

interface Company { id: string; name: string; }
interface Category { id: string; name: string; companyId?: string; }
interface Expense {
  id: string; companyId: string; categoryId: string | null; category: string; description: string; amount: number;
  paidBy: string; date: string; createdAt: string; company: Company;
  payer?: { id: string; name?: string | null };
  expenseCategory?: { id: string; name: string } | null;
  treasury?: { id: string; name: string } | null;
  treasuryTransaction?: { id: string; partyType: string; investorId: string | null; isDeleted?: boolean; status?: string; treasury?: { id: string; name: string; code: string } | null } | null;
}
interface TreasuryOpt { id: string; name: string; companyId: string | null; isDefault?: boolean; }
interface InvestorOpt { id: string; name: string; companyId: string | null; }

const payerName = (expense: Expense) => expense.payer?.name || expense.paidBy;
const MAX_EXPENSE_ROWS = 50;

interface ExpenseRow {
  key: string;
  categoryId: string;
  category: string;
  description: string;
  amount: string;
}

export default function FinancePage() {
  const { t, dir, locale } = useI18n();
  const router = useRouter();
  const confirmAction = useConfirm();
  const askReason = useReasonConfirm();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Expense | null>(null);
  const [formError, setFormError] = useState("");
  const [invalidRowIndex, setInvalidRowIndex] = useState<number | null>(null);
  const [companyId, setCompanyId] = useState("");
  const [treasuries, setTreasuries] = useState<TreasuryOpt[]>([]);
  const [investors, setInvestors] = useState<InvestorOpt[]>([]);
  const [treasuryId, setTreasuryId] = useState("");
  const [investorId, setInvestorId] = useState("");
  const [editingHasVoucher, setEditingHasVoucher] = useState(true);
  const [linkingExpense, setLinkingExpense] = useState<Expense | null>(null);
  const [linkInvestorId, setLinkInvestorId] = useState("");
  const [linkTreasuryId, setLinkTreasuryId] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const { roleKey } = usePermissions();
  const isGM = roleKey === "GENERAL_MANAGER";
  const [search, setSearch] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const rowIdRef = useRef(0);
  /** The id this save attempt sends, reused until the expenses are saved. */
  const saveRequestId = useRef<string>("");
  // The window that says what this expense will take out of the box.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingExpensePayload = useRef<Record<string, unknown> | null>(null);
  const confirmedExpensePayload = useRef<Record<string, unknown> | null>(null);
  // Whether the save actually reached the server. The confirm button used to be
  // able to close the preview and leave the form cleared with no request sent
  // and nothing said, so the attempt is now recorded and checked afterwards.
  const requestSentRef = useRef(false);
  const makeRow = useCallback(
    (): ExpenseRow => ({ key: `expense-row-${++rowIdRef.current}`, categoryId: "", category: "", description: "", amount: "" }),
    []
  );
  const [rows, setRows] = useState<ExpenseRow[]>(() => [
    { key: "expense-row-0", categoryId: "", category: "", description: "", amount: "" },
  ]);
  const PAGE_SIZE = 25;

  /**
   * The period travels with the request, so the server returns the whole window
   * instead of the rows a browser filter happens to have loaded.
   */
  const expensePeriodQuery = (from: string, to: string) => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const query = params.toString();
    return query ? `?${query}` : "";
  };

  const fetchData = useCallback(async () => {
    try {
      const [expenseResult, companyResult, categoryResult] = await Promise.all([
        apiFetch<Expense[]>(`/api/expenses${expensePeriodQuery(dateFrom, dateTo)}`, { action: "load expenses", cache: "no-store" }),
        apiFetch<Company[]>("/api/companies", { action: "load companies", cache: "no-store" }),
        apiFetch<Category[]>("/api/expense-categories", { action: "load expense categories", cache: "no-store" }),
      ]);
      if (
        expenseResult.response.status === 401 ||
        companyResult.response.status === 401 ||
        categoryResult.response.status === 401
      ) {
        signOut({ callbackUrl: "/login" });
        return;
      }
      setExpenses(Array.isArray(expenseResult.data) ? expenseResult.data : []);
      setCompanies(Array.isArray(companyResult.data) ? companyResult.data : []);
      setCategories(Array.isArray(categoryResult.data) ? categoryResult.data : []);
      const [trRes, invRes] = await Promise.all([
        apiFetch<TreasuryOpt[]>("/api/treasury?includeShared=true", { action: "load treasuries", cache: "no-store" }),
        apiFetch<InvestorOpt[]>("/api/investors", { action: "load investors", cache: "no-store" }),
      ]);
      setTreasuries(Array.isArray(trRes.data) ? trRes.data : []);
      setInvestors(Array.isArray(invRes.data) ? invRes.data : []);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  const { refresh, refreshing } = useAutoRefresh(fetchData, ["expenses", "companies"], { immediate: true });

  useAutoAddForm(() => {
    setCompanyId("");
    setTreasuryId("");
    setInvestorId("");
    setEditingHasVoucher(true);
    setExpenseDate("");
    setRows([makeRow()]);
    setEditingId(null);
    setFormError("");
    setShowForm(true);
  });

  const filtered = expenses.filter((expense) => {
    const matchesCompany = !companyFilter || expense.companyId === companyFilter;
    let matchesCategory = true;
    if (categoryFilter) {
      const filterCatObj = categories.find((c) => c.id === categoryFilter);
      const filterCatName = filterCatObj?.name || categoryFilter;
      const expCatName = expense.expenseCategory?.name || expense.category;
      const expCatId = expense.expenseCategory?.id || expense.categoryId;
      matchesCategory = expCatId === categoryFilter || expCatName === filterCatName;
    }
    return (
      matchesCompany &&
      matchesCategory &&
      inDateRange(expense.date || expense.createdAt, dateFrom, dateTo) &&
      (matchesQuery(expense.category, search) ||
        matchesQuery(expense.description, search) ||
        matchesQuery(expense.company?.name, search))
    );
  });

  const hasActiveFilters = companyFilter !== "" || categoryFilter !== "" || dateFrom !== "" || dateTo !== "" || search !== "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const today = formatEgyptDateISO(new Date());
  const currentMonth = today.slice(0, 7);
  const total = filtered.reduce((sum, e) => sum + (e.amount || 0), 0);
  // The date is stored as an instant, and an expense recorded today is Cairo
  // midnight — which in UTC is still yesterday. Comparing the raw ISO string
  // dropped it out of "today" and out of its own month. The calendar day is
  // read in Cairo, which is the day the accountant means.
  const expenseDay = (e: { date?: string | null; createdAt: string }) =>
    formatEgyptDateISO(new Date(e.date || e.createdAt));
  const todayTotal = filtered
    .filter((e) => expenseDay(e) === today)
    .reduce((sum, e) => sum + (e.amount || 0), 0);
  const monthTotal = filtered
    .filter((e) => expenseDay(e).slice(0, 7) === currentMonth)
    .reduce((sum, e) => sum + (e.amount || 0), 0);
  const stats = { count: filtered.length, total, today: todayTotal, month: monthTotal };
  const batchTotal = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

  // Deduplicated category options for table filter:
  const filterCategories = companyFilter
    ? categories.filter((c) => c.companyId === companyFilter)
    : categories;
  const uniqueFilterCategories: { id: string; name: string }[] = [];
  const seenFilterNames = new Set<string>();
  for (const cat of filterCategories) {
    if (!seenFilterNames.has(cat.name)) {
      seenFilterNames.add(cat.name);
      uniqueFilterCategories.push({ id: cat.id, name: cat.name });
    }
  }
  const categoryFilterOptions = uniqueFilterCategories.map((c) => ({ value: c.id, label: c.name }));

  // Deduplicated and company-filtered category options for modal form:
  // System categories carry no companyId (e.g. "مصروفات خزينة") and must stay
  // available in the form; a company-scoped user only sees their company's
  // categories plus those shared ones.
  const modalCategories = companyId
    ? categories.filter((c) => !c.companyId || c.companyId === companyId)
    : categories;
  const uniqueFormCategories: { id: string; name: string }[] = [];
  const seenFormNames = new Set<string>();
  for (const cat of modalCategories) {
    if (!seenFormNames.has(cat.name)) {
      seenFormNames.add(cat.name);
      uniqueFormCategories.push({ id: cat.id, name: cat.name });
    }
  }
  // The record being edited may carry a category that is not in the list (a
  // system category, or one belonging to another company). Show it first so
  // the select never opens blank on a value the record really has.
  const editingCategory = rows.find((row) => row.category)?.category ?? "";
  const formCategoryOptions = (
    editingCategory && !uniqueFormCategories.some((c) => c.name === editingCategory)
      ? [{ id: rows.find((row) => row.category)?.categoryId || editingCategory, name: editingCategory }, ...uniqueFormCategories]
      : uniqueFormCategories
  ).map((c) => ({ value: c.id, label: c.name }));

  const exportExpenses = () => ({
    headers: [
      t("common.date"),
      t("common.company"),
      t("finance.category"),
      t("common.description"),
      t("common.amount"),
      t("finance.paidBy"),
    ],
    rows: filtered.map((expense) => [
      formatEgyptDateISO(expense.date || expense.createdAt),
      expense.company?.name || "",
      expense.expenseCategory?.name || expense.category,
      localizeJournalDescription(expense.description),
      String(expense.amount),
      payerName(expense),
    ]),
  });

  const openCreate = () => {
    setCompanyId("");
    setTreasuryId("");
    setInvestorId("");
    setEditingHasVoucher(true);
    setExpenseDate("");
    setRows([makeRow()]);
    setEditingId(null);
    setFormError("");
    setShowForm(true);
  };

  const openEdit = (expense: Expense) => {
    setSelected(null);
    setCompanyId(expense.companyId);
    setTreasuryId(expense.treasury?.id || "");
    setInvestorId(expense.treasuryTransaction?.investorId || "");
    setEditingHasVoucher(
      Boolean(
        expense.treasuryTransaction &&
          !expense.treasuryTransaction.isDeleted &&
          expense.treasuryTransaction.status !== "REVERSED",
      ),
    );
    setExpenseDate(formatEgyptDateISO(new Date(expense.date || expense.createdAt)));
    const matchedCat =
      expense.expenseCategory?.id ||
      expense.categoryId ||
      categories.find((c) => c.name === expense.category)?.id ||
      "";
    setRows([
      {
        ...makeRow(),
        categoryId: matchedCat,
        category: expense.expenseCategory?.name || expense.category,
        description: expense.description,
        amount: String(expense.amount),
      },
    ]);
    setEditingId(expense.id);
    setFormError("");
    setShowForm(true);
  };

  const patchRow = (key: string, patch: Partial<ExpenseRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const changeCompany = (value: string) => {
    setCompanyId(value);
    setTreasuryId("");
    setInvestorId("");
    setRows((prev) => prev.map((row) => ({ ...row, categoryId: "", category: "" })));
  };

  const selectCategory = (key: string, categoryId: string) => {
    const category = categories.find((c) => c.id === categoryId);
    patchRow(key, { categoryId, category: category?.name || "" });
  };

  const addExpenseRow = () => {
    if (rows.length >= MAX_EXPENSE_ROWS) return;
    setRows((prev) => [...prev, makeRow()]);
  };

  const removeExpenseRow = (key: string) => {
    setRows((prev) => (prev.length === 1 ? prev : prev.filter((row) => row.key !== key)));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e?.preventDefault();
    setFormError("");
    setInvalidRowIndex(null);

    if (!companyId) {
      setFormError(t("finance.selectCompany"));
      return;
    }
    if (rows.length > MAX_EXPENSE_ROWS) {
      setFormError(t("finance.maxRows"));
      return;
    }

    const prepared = rows.map((row) => ({
      categoryId: row.categoryId || null,
      category: row.category.trim(),
      description: row.description.trim(),
      amount: Number(row.amount),
    }));
    const invalidIndex = prepared.findIndex(
      (row) =>
        (!row.categoryId && !row.category) ||
        !row.description ||
        !Number.isFinite(row.amount) ||
        row.amount <= 0
    );
    if (invalidIndex >= 0) {
      setInvalidRowIndex(invalidIndex);
      const row = prepared[invalidIndex];
      setFormError(
        !row.categoryId && !row.category
          ? t("ui.theCategoryIsRequiredLine", { p1: invalidIndex + 1 })
          : `${t("finance.invalidRow")} ${invalidIndex + 1}`
      );
      return;
    }

    // A new expense is shown with its effect on the box before it is saved; an
    // edit keeps its own path.
    if (!editingId && !confirmedExpensePayload.current) {
      const payload = {
        companyId,
        items: prepared,
        treasuryId: treasuryId || undefined,
        investorId: investorId || undefined,
        clientRequestId: saveRequestId.current || (saveRequestId.current = newClientRequestId("exp")),
      };
      pendingExpensePayload.current = payload;
      setImpactPreview(null);
      setImpactError(null);
      setImpactLoading(true);
      try {
        const res = await fetch("/api/expenses/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setImpactError(apiErrorMessage(data, t));
          return;
        }
        setImpactPreview(data as ImpactPreview);
      } catch {
        setImpactError(t("common.error"));
      } finally {
        setImpactLoading(false);
      }
      return;
    }

    setSaving(true);
    try {
      const editing = Boolean(editingId);
      const submitEditOrCreate = async (
        confirmCreateVoucher = false,
        overdraft?: { confirmInsufficientBalance: true; insufficientBalanceReason: string },
      ) =>
        apiFetch<(Expense & { error?: string; code?: string }) | { error?: string; code?: string }>(
          editing ? `/api/expenses/${editingId}` : "/api/expenses/batch",
          {
            method: editing ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              editing
                ? {
                    companyId,
                    ...prepared[0],
                    date: expenseDate || undefined,
                    treasuryId: treasuryId || undefined,
                    investorId: investorId || "",
                    ...(confirmCreateVoucher ? { confirmCreateVoucher: true } : {}),
                    ...(overdraft || {}),
                  }
                : {
                    ...(confirmedExpensePayload.current ?? {
                      companyId,
                      items: prepared,
                      treasuryId: treasuryId || undefined,
                      investorId: investorId || undefined,
                      // One id per save attempt: a double click gets the same expenses back.
                      clientRequestId: saveRequestId.current || (saveRequestId.current = newClientRequestId("exp")),
                    }),
                    ...(overdraft || {}),
                  }
            ),
            action: editing ? "update expense" : "add expenses",
            timeoutMs: 45_000,
          }
        );

      requestSentRef.current = true;
      let { response, data } = await submitEditOrCreate(false);

      if (response.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        ({ response, data } = await submitEditOrCreate(false, acceptance));
      }
      if (response.status === 409 && data && "code" in data && data.code === "EXPENSE_NO_TREASURY_VOUCHER") {
        const confirmed = await confirmAction({
          title: t("ui.anExpenseWithNoTreasury"),
          message: t("ui.thisExpenseIsNotLinked"),
          confirmLabel: t("ui.createTheVoucherAndLink"),
        });
        if (!confirmed) {
          // The dialog closes on a cancel; say out loud that nothing was sent so
          // the button never looks dead.
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        ({ response, data } = await submitEditOrCreate(true));
      }

      if (response.status === 401) {
        signOut({ callbackUrl: "/login" });
        return;
      }
      if (!response.ok) {
        setFormError(apiErrorMessage(data, t));
        return;
      }

      if (editing && data && "id" in data) {
        const updated = data as Expense;
        setExpenses((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      }
      setCompanyId("");
      setTreasuryId("");
      setInvestorId("");
      setEditingHasVoucher(true);
      setExpenseDate("");
      setRows([makeRow()]);
      setEditingId(null);
      setShowForm(false);
      saveRequestId.current = "";
      await fetchData();
      notifyDataChanged(["expenses", "treasury", "investors"]);
      toastSuccess(
        editing
          ? t("common.savedSuccessfully")
          : fill(t("finance.addedExpenses"), { count: prepared.length })
      );
    } catch {
      setFormError(t("common.connectionError"));
    } finally {
      setSaving(false);
      setImpactBusy(false);
      confirmedExpensePayload.current = null;
    }
  };

  const handleDelete = async (id: string) => {
    // Name the record and say what the money does: a delete that only says
    // «سيتم الحذف» leaves the reader guessing about the voucher.
    setDeleteTarget(expenses.find((row) => row.id === id) ?? null);
  };

  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const deleteExpense = async (reason: string) => {
    const record = deleteTarget;
    if (!record) return;
    const id = record.id;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const { response, data } = await apiFetch<{ error?: string }>(`/api/expenses/${id}`, {
        method: "DELETE",
        action: "delete expense",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (response.status === 401) {
        signOut({ callbackUrl: "/login" });
        return;
      }
      if (!response.ok) {
        setDeleteError(apiErrorMessage(data, t));
        return;
      }
      setDeleteTarget(null);
      setExpenses((prev) => prev.filter((e) => e.id !== id));
      setSelected(null);
      await fetchData();
      notifyDataChanged(["expenses", "treasury", "investors"]);
      toastSuccess(successMessage({ action: "deleted", entity: "مصروف", locale }));
    } catch {
      setDeleteError(t("common.connectionError"));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className="space-y-5">
        <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.companyTreasury.surface} ${SECTION_THEME.companyTreasury.border} sm:flex-row sm:items-center sm:justify-between`}>
          <div>
            <div className="flex items-center gap-3">
              <SectionIcon section="companyTreasury" size="sm" />
            <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">
              {t("finance.expenses")}{" "}
              <span className="ms-1 text-sm font-medium text-gray-400">({formatNumberAr(filtered.length)})</span>
            </h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"><Plus size={16} />{t("finance.addMultiple")}</button>
            <button onClick={() => router.push("/expenses/categories")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm font-semibold text-orange-700 transition hover:bg-orange-100"><Tags size={16} />{t("finance.expenseCategories")}</button>
          </div>
        </div>

        <StatsCards
        section="companyTreasury"
          columns={4}
          stats={[
            { label: t("finance.stats.count"), value: formatNumberByLocale(stats.count, locale), icon: <Receipt size={18} />, tone: "sky" },
            { label: t("finance.stats.total"), value: t("ui.p1Egp", { p1: formatNumberByLocale(stats.total, locale) }), icon: <Wallet size={18} />, tone: "purple" },
            { label: t("finance.stats.today"), value: t("ui.p1Egp", { p1: formatNumberByLocale(stats.today, locale) }), icon: <CalendarDays size={18} />, tone: "amber" },
            { label: t("finance.stats.thisMonth"), value: t("ui.p1Egp", { p1: formatNumberByLocale(stats.month, locale) }), icon: <CalendarDays size={18} />, tone: "green" },
          ]}
        />

        {formError && (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="status">
            <span>{formError}</span>
            <button onClick={() => setFormError("")} aria-label={t("common.close")} className="text-inherit">✕</button>
          </div>
        )}

        <FormModal
          open={showForm}
          onClose={() => { setShowForm(false); setEditingId(null); setExpenseDate(""); }}
          title={editingId ? t("finance.editExpense") : t("finance.addMultiple")}
          wide
        >
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-sky-100 bg-sky-50/70 px-3.5 py-3 text-xs leading-relaxed text-sky-800">
              <Receipt size={16} className="mt-0.5 shrink-0" />
              <span>{editingId ? t("ui.editTheRecordedExpense") : t("finance.batchHint")}</span>
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">
                {t("finance.selectCompany")}<span className="text-red-500 ms-0.5">*</span>
              </label>
              <select
                value={companyId}
                onChange={(e) => changeCompany(e.target.value)}
                disabled={Boolean(editingId)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
                required
              >
                <option value="">{t("finance.selectCompany")}</option>
                {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
              {!companyId && <p className="text-xs text-amber-600">{t("finance.selectCompanyFirst")}</p>}
            </div>

            {editingId && companyId && (
              <div className="space-y-2">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <label htmlFor="date" className="block text-sm font-medium text-slate-700">{t("common.date")}</label>
                    <DateField id="date"
                      value={expenseDate}
                      onChange={(iso) => setExpenseDate(iso)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="theTreasuryPaid" className="block text-sm font-medium text-slate-700">{t("ui.theTreasuryPaid")}</label>
                    <select id="theTreasuryPaid"
                      value={treasuryId}
                      onChange={(e) => setTreasuryId(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.theCurrentDefaultTreasury")}</option>
                      {treasuries.filter((x) => x.companyId === companyId || x.companyId === null).map((x) => (
                        <option key={x.id} value={x.id}>{treasuryOptionLabel(x)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="investorOptional" className="block text-sm font-medium text-slate-700">{t("ui.investorOptional")}</label>
                    <select id="investorOptional"
                      value={investorId}
                      onChange={(e) => setInvestorId(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.noInvestorLink")}</option>
                      {investors.filter((x) => x.companyId === companyId).map((x) => (
                        <option key={x.id} value={x.id}>{x.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {!editingHasVoucher && (
                  <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                    {t("ui.thisExpenseHasNoTreasury")}
                  </p>
                )}
                <p className="text-xs text-amber-700">
                  {t("ui.editingTheDescriptionDateCategory")}
                </p>
              </div>
            )}

            {!editingId && companyId && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="theTreasuryPaid-2" className="block text-sm font-medium text-slate-700">{t("ui.theTreasuryPaid")}</label>
                  <select id="theTreasuryPaid-2" value={treasuryId} onChange={(e) => setTreasuryId(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="">{t("ui.theCompanySDefaultTreasury")}</option>
                    {treasuries.filter((x) => x.companyId === companyId || x.companyId === null).map((x) => (<option key={x.id} value={x.id}>{treasuryOptionLabel(x)}</option>))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="investorOptional-2" className="block text-sm font-medium text-slate-700">{t("ui.investorOptional")}</label>
                  <select id="investorOptional-2" value={investorId} onChange={(e) => setInvestorId(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="">{t("ui.noInvestorLink")}</option>
                    {investors.filter((x) => x.companyId === companyId).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
                  </select>
                  {investorId && <p className="text-xs text-slate-500">{t("ui.theExpenseWillAppearUnder")}</p>}
                </div>
              </div>
            )}

            <div className="space-y-3">
              {!editingId && (
                <div className="hidden gap-3 px-1 text-xs font-medium text-slate-500 md:grid md:grid-cols-[1.25fr_0.7fr_1.3fr]">
                  <span>{t("finance.category")}</span>
                  <span>{t("common.amount")}</span>
                  <span>{t("common.description")}</span>
                </div>
              )}

              {rows.map((row, index) => (
                <div key={row.key} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-white px-1.5 text-[11px] text-slate-500 ring-1 ring-slate-200">{index + 1}</span>
                      {t("finance.rowNumber")}
                    </span>
                    {!editingId && rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeExpenseRow(row.key)}
                        title={t("finance.removeRow")}
                        aria-label={t("finance.removeRow")}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50"
                      >
                        <Trash2 size={13} />{t("common.remove")}
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-[1.25fr_0.7fr_1.3fr]">
                    <SelectWithAdd
                      hideLabel
                      value={row.categoryId}
                      onChange={(value) => selectCategory(row.key, value)}
                      options={formCategoryOptions}
                      placeholder={t("finance.selectCategory")}
                      buttonTitle={t("finance.addCategory")}
                      required
                      disabled={!companyId}
                      quickAddTitle={t("finance.addCategory")}
                      quickAddFields={[
                        { key: "name", label: t("finance.categoryName"), required: true },
                        { key: "companyId", label: t("common.company"), type: "select", required: true, options: companies.map((c) => ({ value: c.id, label: c.name })) },
                      ]}
                      quickAddDefaults={{ companyId }}
                      quickAddEndpoint="/api/expense-categories"
                      onQuickAddSuccess={(item) => {
                        const newCompanyId = item.companyId || companyId;
                        setCategories((prev) => [...prev, { id: item.id, name: item.name, companyId: newCompanyId }]);
                        patchRow(row.key, { categoryId: item.id, category: item.name });
                        // This saves a بند مصروف, not a مصروف: name the thing it saved.
                        toastSuccess(successMessage({ action: "saved", entity: "بند مصروف", reference: item.name ?? null, locale }));
                        notifyDataChanged(["expenses"]);
                      }}
                    />
                    {invalidRowIndex === index && !row.categoryId && !row.category.trim() && (
                      <p className="text-xs text-red-600 md:col-span-3" role="alert">{`اختار «${t("ui.expenseCategory")}»`}</p>
                    )}
                    <input
                      type="number"
                      value={row.amount}
                      onChange={(e) => patchRow(row.key, { amount: e.target.value })}
                      placeholder={t("common.amount")}
                      aria-label={t("common.amount")}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                      min="0"
                      step="0.01"
                    />
                    {invalidRowIndex === index && (!Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0) && (
                      <p className="text-xs text-red-600" role="alert">{t("finance.invalidRow")}</p>
                    )}
                    <textarea
                      value={row.description}
                      onChange={(e) => patchRow(row.key, { description: e.target.value })}
                      placeholder={t("common.description")}
                      aria-label={t("common.description")}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      rows={2}
                      required
                    />
                    {invalidRowIndex === index && !row.description.trim() && (
                      <p className="text-xs text-red-600" role="alert">{`اكتب «${t("common.description")}»`}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {!editingId && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={addExpenseRow}
                  disabled={rows.length >= MAX_EXPENSE_ROWS}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus size={15} />{t("finance.addRow")}
                </button>
                <span className="text-xs text-slate-400">{t("finance.maxRows")}</span>
              </div>
            )}

            <div className="sticky bottom-0 -mx-5 -mb-5 mt-2 flex flex-col gap-3 border-t border-slate-100 bg-white/95 px-5 py-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                <span className="text-slate-500">{t("finance.batchCount")}: <strong className="text-slate-800">{rows.length}</strong></span>
                <span className="text-slate-500">{t("finance.batchTotal")}: <strong className="text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberByLocale(batchTotal, locale) })}</strong></span>
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
                <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white">{editingId ? <Save size={16} /> : <Plus size={16} />}</SubmitButton>
              </div>
            </div>
          </form>
        </FormModal>

        <FormModal open={!!selected} onClose={() => setSelected(null)} title={selected ? t("finance.expenses") : ""} wide>
          {selected && (
            <>
              <div className="mb-4 grid grid-cols-1 gap-3 text-sm text-slate-700 md:grid-cols-2 xl:grid-cols-3">
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.date")}</span><span className="mt-1 block font-medium text-slate-800"><DateOnlyCell value={selected.date || selected.createdAt} /></span></div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.company")}</span><span className="mt-1 block font-medium text-slate-800">{selected.company?.name || "—"}</span></div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("finance.category")}</span><span className="mt-1 block font-medium text-slate-800">{selected.expenseCategory?.name || selected.category}</span></div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.amount")}</span><span className="mt-1 block font-bold text-slate-800">{formatNumberAr(selected.amount)}</span></div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("finance.paidBy")}</span><span className="mt-1 block font-medium text-slate-800">{payerName(selected)}</span></div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 md:col-span-2 xl:col-span-3"><span className="block text-xs text-gray-500">{t("common.description")}</span><span className="mt-1 block font-medium text-slate-800">{selected.description}</span></div>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={() => setSelected(null)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.close")}</button>
                <button onClick={() => openEdit(selected)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700">
                  <Pencil size={14} />{t("common.edit")}
                </button>
                <button onClick={() => handleDelete(selected.id)} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700">
                  <Trash2 size={14} />{t("common.delete")}
                </button>
              </div>
            </>
          )}
        </FormModal>

        <CompanyTabs
          companies={companies}
          value={companyFilter}
          onChange={(v) => { setCompanyFilter(v); setPage(1); }}
          loading={loading}
        />

        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
            <div className="w-full md:w-80 md:flex-none"><SearchInput value={search} onChange={setSearch} placeholder={t("finance.searchPlaceholder")} /></div>
            <FilterSelect value={categoryFilter} onChange={(v) => { setCategoryFilter(v); setPage(1); }} options={categoryFilterOptions} allLabel={`${t("finance.categoryFilter")} — ${t("common.all")}`} className="md:w-44" />
            <DateRangeFilter from={dateFrom} to={dateTo} onFromChange={(v) => { setDateFrom(v); setPage(1); }} onToChange={(v) => { setDateTo(v); setPage(1); }} />
            {hasActiveFilters && (
              <button onClick={() => { setSearch(""); setCompanyFilter(""); setCategoryFilter(""); setDateFrom(""); setDateTo(""); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
                {t("common.resetFilters")}
              </button>
            )}
            <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
              <RefreshButton onRefresh={refresh} refreshing={refreshing} />
              <TablePrintButton page="finance" title={"المصروفات"} filename="expenses" getRows={exportExpenses} />
              <ExportButton filename="expenses" getExport={exportExpenses} columnTypes={["date", "text", "text", "text", "number", "text"]} disabled={filtered.length === 0} />
            </div>
          </div>
          {loading ? (
            <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
              <PrinterLoader size="md" label={t("common.loading")} />
            </div>
          ) : expenses.length === 0 ? (
            <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 px-6 py-8 text-center">
              <p className="max-w-md text-sm text-gray-500">{t("finance.noExpensesHint")}</p>
              <button
                type="button"
                onClick={() => router.push("/expenses/categories")}
                className="inline-flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm font-semibold text-orange-700 transition hover:bg-orange-100"
              >
                <Tags size={16} />{t("finance.openExpenseCategories")}
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <p className="text-sm text-gray-400">{t("common.noData")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("finance.category")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.description")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.amount")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.treasury")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("finance.paidBy")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {paged.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                    </tr>
                  )}
                  {paged.map((expense) => (
                    <tr key={expense.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm"><DateOnlyCell value={expense.date || expense.createdAt} /></td>
                      <td className="px-4 py-3 text-sm">{expense.expenseCategory?.name || expense.category}</td>
                      <td className="px-4 py-3 text-sm">{localizeJournalDescription(expense.description)}</td>
                      <td className="px-4 py-3 text-sm">{expense.company?.name || "—"}</td>
                      <td className="px-4 py-3 text-sm">{formatNumberAr(expense.amount)}</td>
                      <td className="px-4 py-3 text-sm">
                        {expense.treasury?.name || expense.treasuryTransaction?.treasury?.name || t("ui.noVoucher")}
                        {expense.treasuryTransaction?.partyType === "INVESTOR" && (
                          <span className="ms-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">{t("ui.investor_2")}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm">{payerName(expense)}</td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <button onClick={() => setSelected(expense)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.view")}>
                            <Eye size={14} />{t("common.view")}
                          </button>
                          {/* A plain link: the browser opens the document page
                              itself, so nothing in the screen can make it fail. */}
                          <a
                            href={`/print/expense/${encodeURIComponent(expense.id)}?lang=${locale === "en" ? "en" : "ar"}`}
                            target="_blank"
                            rel="noopener"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                            title={t("common.print")}
                          >
                            <Printer size={14} />{t("common.print")}
                          </a>
                          <button onClick={() => openEdit(expense)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.edit")}>
                            <Pencil size={14} />{t("common.edit")}
                          </button>
                          {isGM && expense.treasuryTransaction?.partyType !== "INVESTOR" && (
                            <button onClick={() => { setLinkingExpense(expense); setLinkInvestorId(""); setLinkTreasuryId(expense.treasury?.id || ""); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("ui.linkToAnInvestor")}>
                              {t("ui.linkToAnInvestor")}
                            </button>
                          )}
                          <button onClick={() => handleDelete(expense.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("common.delete")}>
                            <Trash2 size={14} />{t("common.delete")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} />
        </div>
      </div>
      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("common.delete")}
        subject={
          deleteTarget
            ? `${deleteTarget.description || deleteTarget.category || ""} · ${formatNumberAr(Number(deleteTarget.amount ?? 0))} ج.م`
            : undefined
        }
        consequences={
          deleteTarget
            ? [
                t("ui.theExpenseIsDeleted"),
                deleteTarget.treasuryTransaction
                  ? t("ui.theTreasuryVoucherItPostedIsReversed", {
                      p1: formatNumberAr(Number(deleteTarget.amount ?? 0)),
                    })
                  : t("ui.itHasNoTreasuryVoucherSoNoCashMoves"),
              ]
            : []
        }
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={(reason) => void deleteExpense(reason)}
      />

      <FormModal open={Boolean(linkingExpense)} onClose={() => setLinkingExpense(null)} title={t("ui.linkTheExpenseToAn")}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t("ui.chooseTheInvestorThisPayment")}</p>
          {(!linkingExpense?.treasuryTransaction || linkingExpense.treasuryTransaction.isDeleted) && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
              {t("ui.thisExpenseHasNoTreasury_2")}
            </div>
          )}
          <select value={linkInvestorId} onChange={(e) => setLinkInvestorId(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm">
            <option value="">{t("ui.chooseTheInvestor_2")}</option>
            {investors.filter((x) => x.companyId === linkingExpense?.companyId).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
          </select>
          {(!linkingExpense?.treasuryTransaction || linkingExpense.treasuryTransaction.isDeleted) && (
            <select value={linkTreasuryId} onChange={(e) => setLinkTreasuryId(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm">
              <option value="">{t("ui.chooseTheTreasury_2")}</option>
              {treasuries.filter((x) => x.companyId === linkingExpense?.companyId || x.companyId === null).map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </select>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setLinkingExpense(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">{t("common.cancel")}</button>
            <button
              type="button"
              disabled={
                !linkInvestorId ||
                ((!linkingExpense?.treasuryTransaction || linkingExpense.treasuryTransaction.isDeleted) && !linkTreasuryId)
              }
              onClick={async () => {
                if (!linkingExpense) return;
                const needsVoucher = !linkingExpense.treasuryTransaction || linkingExpense.treasuryTransaction.isDeleted;
                const { response, data } = await apiFetch<{ error?: string }>(`/api/expenses/${linkingExpense.id}/link-investor`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ investorId: linkInvestorId, treasuryId: needsVoucher ? linkTreasuryId : undefined }),
                  action: "link expense to investor",
                });
                if (!response.ok) { toastError(data?.error || t("ui.couldNotLink")); return; }
                toastSuccess(t("ui.theExpenseWasLinkedTo"));
                setLinkingExpense(null);
                notifyDataChanged(["expenses", "investors"]);
                await fetchData();
              }}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("ui.link")}
            </button>
          </div>
        </div>
      </FormModal>

      <ImpactPreviewDialog
        open={impactLoading || Boolean(impactPreview) || Boolean(impactError)}
        preview={impactPreview}
        loading={impactLoading}
        busy={impactBusy}
        error={impactError}
        onCancel={() => {
          if (impactBusy) return;
          pendingExpensePayload.current = null;
          setImpactPreview(null);
          setImpactError(null);
        }}
        onConfirm={() => {
          const payload = pendingExpensePayload.current;
          if (!payload) return;
          const shown = impactPreview;
          confirmedExpensePayload.current = payload;
          setImpactBusy(true);
          setImpactPreview(null);
          setImpactError(null);
          requestSentRef.current = false;
          void handleSubmit().then(() => {
            // Nothing was sent: say so, and name the treasury, its balance and
            // the amount, instead of closing on a form that looks saved.
            if (requestSentRef.current) return;
            const treasuryName = treasuries.find((item) => item.id === treasuryId)?.name ?? t("ui.theDefaultTreasury");
            const amount = Number(shown?.amounts?.[0]?.value ?? 0);
            const balanceLine = shown?.effects?.find((line) => typeof line.before === "number" || typeof line.before === "string");
            const balance = balanceLine?.before ?? "—";
            setFormError(
              t("ui.nothingWasSentP1FromP2BalanceP3", {
                p1: formatNumberAr(amount),
                p2: treasuryName,
                p3: String(balance),
              }),
            );
          });
        }}
      />
    </div>
  );
}
