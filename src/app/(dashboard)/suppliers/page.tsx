"use client";

import SortableTh from "@/components/SortableTh";
import { arabicFieldError } from "@/lib/arabic-form-validation";
import { useEffect, useState } from "react";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { successMessage } from "@/lib/success-message";
import Link from "next/link";
import { useI18n } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { buildExportPayload } from "@/lib/entity-columns";
import { Eye, FileText, Pencil, Plus, RotateCcw, Trash2, Upload, Save, Wallet, Truck, Users, Building2, Printer, Package } from "lucide-react";
import ImportDialog from "@/components/ImportDialog";
import { useConfirm, useToast } from "@/components/UIProvider";
import FormModal from "@/components/FormModal";
import StatsCards from "@/components/StatsCards";
import SubmitButton from "@/components/SubmitButton";
import { apiErrorMessage } from "@/lib/api-client";
import { FormFieldError } from "@/components/FormFieldError";
import { clearFieldError, contactFieldErrors, fieldErrorsFrom, type FieldErrors } from "@/lib/contact-field-errors";
import { fetchPhoneOwners } from "@/lib/phone-duplicate-client";
import { phoneDuplicateWarning } from "@/lib/phone-duplicate";
import { DateTimeCell } from "@/components/DateTimeCell";
import RefreshButton from "@/components/RefreshButton";
import SupplierStatementModal from "@/components/SupplierStatementModal";
import RecordSupplierPaymentModal, { type SupplierForPayment } from "@/components/RecordSupplierPaymentModal";
import {
  buildSupplierStatement,
  buildSupplierStatementPrintHtml,
  type PurchaseOrderLite,
  type PurchaseReturnLite,
  type SupplierPaymentLite,
} from "@/lib/supplier-statement";
import { getJumlaSupplierInvoices } from "@/lib/jumla-suppliers-ledger";
import { printHtmlDocument } from "@/lib/print-document";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { notifyDataChanged } from "@/lib/data-events";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { formatNumberAr } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";

interface Supplier {
  id: string;
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  taxNumber?: string | null;
  companyId: string;
  isActive: boolean;
  createdAt: string;
  company?: Company;
  balance?: number;
  /** Opening balance from the supplier's ledger row: the books' 2001 for him. */
  openingBalance?: number;
  totalPurchases?: number;
  totalPayments?: number;
  returnsTotal?: number;
  ordersCount?: number;
  lastOrderDate?: string | null;
  lastPaymentDate?: string | null;
  lastPaymentAmount?: number;
  purchaseOrders?: PurchaseOrderLite[];
  returns?: PurchaseReturnLite[];
  payments?: SupplierPaymentLite[];
}
interface Company {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  tradeRegister?: string | null;
}

const emptyForm = {
  name: "",
  contactName: "",
  phone: "",
  email: "",
  address: "",
  taxNumber: "",
  companyId: "",
};

export default function SuppliersPage() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Supplier | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState("");
  // A refused field keeps its own line under the input until it is corrected.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [companyFilter, setCompanyFilter] = useState("");
  // «الكل» keeps the archived suppliers in reach: a supplier archived because he
  // still carried invoices used to leave the list for good.
  const [archivedFilter, setArchivedFilter] = useState<"0" | "1" | "all">("0");
  const [showImport, setShowImport] = useState(false);
  const [page, setPage] = useState(1);
  // The order the whole list is read in: largest balance due first, as before.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "balance", dir: "desc" });
  const [orders, setOrders] = useState<PurchaseOrderLite[]>([]);
  const [returns, setReturns] = useState<PurchaseReturnLite[]>([]);
  const [payments, setPayments] = useState<SupplierPaymentLite[]>([]);
  const [statementId, setStatementId] = useState<string | null>(null);
  const [paymentSupplier, setPaymentSupplier] = useState<SupplierForPayment | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const PAGE_SIZE = 25;
  const [total, setTotal] = useState(0);
  const [serverStats, setServerStats] = useState({ total: 0, active: 0, companiesCount: 0, totalBalance: 0 });

  const fetchSuppliers = async () => {
    try {
      // Filtering and paging happen in the database: the search box used to
      // filter rows the browser had already downloaded, so the totals above the
      // table only ever described the rows that happened to be loaded.
      const query = new URLSearchParams();
      query.set("page", String(page));
      query.set("pageSize", String(PAGE_SIZE));
      if (search.trim()) query.set("q", search.trim());
      if (companyFilter) query.set("companyId", companyFilter);
      query.set("archived", archivedFilter);
      query.set("sort", sort.field);
      query.set("dir", sort.dir);
      const [res, companyRes] = await Promise.all([fetch(`/api/suppliers?${query.toString()}`, { cache: "no-store" }), fetch("/api/companies", { cache: "no-store" })]);
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        setSuppliers([]);
        return;
      }
      const data = await res.json();
      const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
      setSuppliers(list);
      setTotal(Array.isArray(data) ? data.length : Number(data?.total ?? list.length));
      if (!Array.isArray(data) && data?.stats) setServerStats(data.stats);

      // Collect all orders, returns, and payments across suppliers for instant statement modal
      const allOrders: PurchaseOrderLite[] = [];
      const allReturns: PurchaseReturnLite[] = [];
      const allPayments: SupplierPaymentLite[] = [];
      for (const s of list) {
        if (Array.isArray(s.purchaseOrders)) allOrders.push(...s.purchaseOrders);
        if (Array.isArray(s.returns)) allReturns.push(...s.returns);
        if (Array.isArray(s.payments)) allPayments.push(...s.payments);
      }
      setOrders(allOrders);
      setReturns(allReturns);
      setPayments(allPayments);

      setCompanies(await companyRes.json());
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSuppliers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, search, companyFilter, archivedFilter, sort.field, sort.dir]);
  const { refresh, refreshing } = useAutoRefresh(fetchSuppliers, ["suppliers", "purchases", "returns", "payments"]);

  // The server already applied the filter and the page window; these are the
  // rows on screen and the totals for everything that matched.
  const filtered = suppliers;
  const hasActiveFilters = companyFilter !== "" || search !== "" || archivedFilter !== "0";
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered;
  const stats = serverStats.total || total ? serverStats : { total: total || filtered.length, active: 0, companiesCount: 0, totalBalance: 0 };

  // One payload for the workbook, the print button and the importer, built from
  // the shared column registry: whatever this page exports, it can read back.
  // The workbook holds every supplier that matches the filter, not the page.
  const exportSuppliers = async () => {
    const all: unknown[] = [];
    for (let p = 1; ; p += 1) {
      const query = new URLSearchParams({ page: String(p), pageSize: "200" });
      if (search.trim()) query.set("q", search.trim());
      if (companyFilter) query.set("companyId", companyFilter);
      const res = await fetch(`/api/suppliers?${query.toString()}`, { cache: "no-store" });
      if (!res.ok) break;
      const body = await res.json().catch(() => null);
      const rows = Array.isArray(body?.items) ? body.items : [];
      all.push(...rows);
      if (rows.length === 0 || all.length >= Number(body?.total ?? all.length)) break;
    }
    return buildExportPayload(
      "suppliers",
      all as Record<string, unknown>[],
      locale === "en" ? "en" : "ar",
      { machine: t("products.machine"), sparePart: t("products.sparePart") },
      "suppliers",
    );
  };

  // Readable by roles that may not write to it: the buttons follow the matrix.
  const { canAct } = usePermissions();
  const canAdd = canAct("suppliers", "add");
  const canEdit = canAct("suppliers", "edit");
  const canDelete = canAct("suppliers", "delete");

  const openCreate = () => {
    setForm(emptyForm);
    setEditingId(null);
    setFormError("");
    setFieldErrors({});
    setShowForm(true);
  };

  useAutoAddForm(openCreate);

  const openEdit = (supplier: Supplier) => {
    setSelected(null);
    setForm({
      name: supplier.name,
      contactName: supplier.contactName || "",
      phone: supplier.phone || "",
      email: supplier.email || "",
      address: supplier.address || "",
      taxNumber: supplier.taxNumber || "",
      companyId: supplier.companyId || "",
    });
    setEditingId(supplier.id);
    setFormError("");
    setFieldErrors({});
    setShowForm(true);
  };

  const [detailsTab, setDetailsTab] = useState<"statement" | "invoices" | "contact">("statement");

  const openPaymentModal = (supplier: SupplierForPayment) => {
    setPaymentSupplier(supplier);
    setShowPaymentModal(true);
  };

  const openDetails = async (supplier: Supplier) => {
    setSelected(supplier);
    setDetailsTab("statement");
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}`);
      if (res.ok) {
        const fullData = await res.json();
        if (fullData && fullData.id === supplier.id) {
          setSelected((prev) => (prev?.id === supplier.id ? { ...prev, ...fullData } : prev));
          if (Array.isArray(fullData.purchaseOrders)) {
            setOrders((prev) => [...prev.filter((o) => o.supplierId !== supplier.id), ...fullData.purchaseOrders]);
          }
          if (Array.isArray(fullData.returns)) {
            setReturns((prev) => [...prev.filter((r) => r.supplierId !== supplier.id), ...fullData.returns]);
          }
          if (Array.isArray(fullData.payments)) {
            setPayments((prev) => [...prev.filter((p) => p.supplierId !== supplier.id), ...fullData.payments]);
          }
        }
      }
    } catch {
      // Keep basic info
    }
  };

  const openStatement = async (supplierId: string) => {
    setStatementId(supplierId);
    const target = suppliers.find((s) => s.id === supplierId);
    if (!target?.purchaseOrders || target.purchaseOrders.length === 0) {
      try {
        const res = await fetch(`/api/suppliers/${supplierId}`);
        const data = await res.json();
        if (data && Array.isArray(data.purchaseOrders)) {
          setOrders((prev) => [...prev.filter((o) => o.supplierId !== supplierId), ...data.purchaseOrders]);
          if (Array.isArray(data.returns)) {
            setReturns((prev) => [...prev.filter((r) => r.supplierId !== supplierId), ...data.returns]);
          }
          if (Array.isArray(data.payments)) {
            setPayments((prev) => [...prev.filter((p) => p.supplierId !== supplierId), ...data.payments]);
          }
        }
      } catch {
        // Modal still opens; statement engine handles empty arrays.
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // Name the field: «مطلوب» alone was the same word for both.
    const refusal =
      arabicFieldError({ required: true, type: "text", label: t("suppliers.name"), value: form.name }) ??
      arabicFieldError({ required: true, type: "select-one", label: t("common.company"), value: form.companyId });
    if (refusal) {
      setFormError(refusal);
      return;
    }
    // The phone and email rules answer here first, under the field they refuse.
    const contactErrors = contactFieldErrors({ phone: form.phone, email: form.email });
    if (Object.keys(contactErrors).length > 0) {
      setFieldErrors(contactErrors);
      setFormError("");
      return;
    }
    setFieldErrors({});
    // The same warning as the customer form: the number is how the office knows
    // a party, so a second card on the same number is named before the save.
    const phoneOwners = await fetchPhoneOwners(form.phone, { supplierId: editingId });
    if (phoneOwners.length) {
      const warning = phoneDuplicateWarning(form.phone, phoneOwners);
      if (!(await confirmAction(warning))) return;
    }
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch(editingId ? `/api/suppliers/${editingId}` : "/api/suppliers", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const named = fieldErrorsFrom(data);
        if (Object.keys(named).length > 0) {
          setFieldErrors(named);
          // The refusal lands under its field and in a toast: a field with no
          // error slot would otherwise swallow it, and «حفظ» would look dead.
          const first = Object.values(named)[0] ?? "";
          setFormError(first);
          if (first) toastError(first);
          return;
        }
        setFormError(apiErrorMessage(data, t));
        return;
      }
      // Name the supplier on the way out: the screen was saying «تم حفظ مورد»
      // with no name, and the office saves several in a row.
      const savedName = (data as { name?: string | null } | null)?.name ?? form.name.trim() ?? null;
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
      // A save must land on screen now, not behind the freshness window the
      // passive refreshes use: the list kept saying «الموردون (1)» until the
      // page was reloaded.
      refresh({ force: true });
      notifyDataChanged(["suppliers", "purchases"]);
      toastSuccess(successMessage({ action: "saved", entity: "مورد", reference: savedName || null, locale }));
    } finally {
      setSaving(false);
    }
  };

  const restoreSupplier = async (supplier: { id: string; name: string }) => {
    const confirmed = await confirmAction({
      title: `${t("ui.restore")}: ${supplier.name}`,
      message: t("ui.restoreP1ItComesBackTo", { p1: supplier.name }),
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("ui.p1WasRestored", { p1: supplier.name }));
      refresh({ force: true });
      notifyDataChanged(["suppliers", "purchases"]);
    } catch {
      toastError(t("common.error"));
    }
  };

  const handleDelete = async (id: string) => {
    // The dialog names the supplier: "are you sure?" alone cannot tell two
    // suppliers apart, and a deleted supplier takes its balances with it.
    const record = suppliers.find((row) => row.id === id);
    const recordLabel = record?.name ? ` «${record.name}»` : "";
    if (!(await confirmAction({
      title: dir === "rtl" ? t("ui.confirmDeletingTheSupplierP1", { p1: recordLabel }) : `Confirm supplier deletion${recordLabel}`,
      message:
        dir === "rtl"
          ? t("ui.supplierP1WillBeDeleted", { p1: recordLabel })
          : `Supplier${recordLabel} will be deleted permanently with its balance and linked records. This cannot be undone.`,
    }))) return;
    const res = await fetch(`/api/suppliers/${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
      return;
    }
    setSelected(null);
    refresh({ force: true });
    notifyDataChanged(["suppliers", "purchases"]);
    // A supplier that still carries live records is archived, not deleted, and
    // the server says why: show that instead of a plain "deleted" toast.
    toastSuccess(
      data?.archived && data?.message
        ? data.message
        : successMessage({ action: "deleted", entity: "مورد", reference: record?.name ?? null, locale }),
    );
  };

  const setField = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${SECTION_THEME.suppliers.border} ${SECTION_THEME.suppliers.surface}`}>
        <div>
          <div className="flex items-center gap-2">
            <SectionIcon section="suppliers" size="sm" />
            <p className="text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">ERP</p>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">
            {t("suppliers.title")}{" "}
            <span className="ms-1 text-sm font-medium text-gray-400">({formatNumberAr(filtered.length)})</span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/suppliers/balances"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-700 shadow-sm transition hover:bg-amber-100"
          >
            <Wallet size={16} />{t("suppliers.balancesBtn")}
          </Link>
          {canAdd && (
          <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700">
            <Plus size={16} />{t("suppliers.addSupplier")}
          </button>
          )}
        </div>
      </div>

      <StatsCards
        section="suppliers"
        columns={4}
        stats={[
          { label: t("suppliers.stats.total"), value: formatNumberAr(stats.total), icon: <Truck size={18} />, tone: "sky" },
          { label: t("suppliers.stats.active"), value: formatNumberAr(stats.active), icon: <Users size={18} />, tone: "green" },
          { label: t("suppliers.balanceDue"), value: t("ui.p1Egp", { p1: formatNumberAr(stats.totalBalance) }), icon: <Wallet size={18} />, tone: "amber" },
          { label: t("suppliers.stats.companies"), value: formatNumberAr(stats.companiesCount), icon: <Building2 size={18} />, tone: "purple" },
        ]}
      />

      {formError && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="status">
          <span>{formError}</span>
          <button onClick={() => setFormError("")} aria-label={t("common.close")} className="text-inherit">✕</button>
        </div>
      )}

      <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); }} title={editingId ? t("suppliers.editSupplier") : t("suppliers.addSupplier")} wide>
        <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-1">{t("suppliers.name")}</label>
            <input
              id="supplier-field-1"
              type="text"
              value={form.name}
              onChange={(e) => { setField("name", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "name")); }}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? "supplier-name-error" : undefined}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
            <FormFieldError id="supplier-name-error" message={fieldErrors.name} />
            {!fieldErrors.name && formError && !form.name.trim() && <p className="text-xs text-red-600" role="alert">{`اكتب «${t("suppliers.name")}»`}</p>}
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-2">{t("suppliers.contactName")}</label>
            <input id="supplier-field-2" type="text" value={form.contactName} onChange={(e) => setField("contactName", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-3">{t("suppliers.phone")}</label>
            <input id="supplier-field-3" type="text" value={form.phone} onChange={(e) => { setField("phone", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "phone")); }} aria-invalid={Boolean(fieldErrors.phone)} aria-describedby={fieldErrors.phone ? "supplier-phone-error" : undefined} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <FormFieldError id="supplier-phone-error" message={fieldErrors.phone} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-4">{t("suppliers.email")}</label>
            <input id="supplier-field-4" type="email" value={form.email} onChange={(e) => { setField("email", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "email")); }} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "supplier-email-error" : undefined} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <FormFieldError id="supplier-email-error" message={fieldErrors.email} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-5">{t("suppliers.address")}</label>
            <input id="supplier-field-5" type="text" value={form.address} onChange={(e) => setField("address", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700" htmlFor="supplier-field-6">{t("suppliers.taxNumber")}</label>
            <input id="supplier-field-6" type="text" value={form.taxNumber} onChange={(e) => setField("taxNumber", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="company" className="block text-sm font-medium text-slate-700">{t("common.company")}<span className="ms-1 text-red-600" aria-hidden="true">*</span></label>
            <select id="company" value={form.companyId} onChange={(e) => setField("companyId", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required>
              <option value="">{t("companies.selectCompany")}</option>{companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
            {formError && !form.companyId && <p className="text-xs text-red-600" role="alert">{`اختار «${t("common.company")}»`}</p>}
          </div>
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end md:col-span-2 lg:col-span-3">
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <FormModal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? t("ui.supplierDetailsP1", { p1: selected.name }) : ""}
        wide
      >
        {selected && (() => {
          const st = buildSupplierStatement(selected.id, orders, returns, selected.name, payments, locale, Number(selected.openingBalance ?? 0));
          const invList = getJumlaSupplierInvoices(selected.name);
          const dateFmt = (v: string) => {
            try {
              if (v.includes("/")) return v;
              return new Date(v).toLocaleDateString("ar-EG-u-nu-latn");
            } catch {
              return v;
            }
          };

          return (
            <div className="space-y-4">
              {/* Header Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-black text-slate-900">{selected.name}</h2>
                    {st.code && (
                      <span className="rounded-md bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">
                        {t("ui.codeP1_2", { p1: st.code })}
                      </span>
                    )}
                    <span className="rounded-md bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">
                      {selected.company?.name || t("ui.jumlaMachinesCo")}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {selected.phone ? t("ui.phoneP1", { p1: selected.phone }) : ""} {selected.contactName ? t("ui.contactP1", { p1: selected.contactName }) : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => {
                      const s = selected;
                      setSelected(null);
                      openPaymentModal(s);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
                  >
                    <Wallet size={14} />
                    {t("ui.recordAPayment")}
                  </button>
                  <div className="rounded-lg bg-amber-100 border border-amber-300 px-3 py-1.5 text-end">
                    <span className="block text-[10px] font-bold text-amber-800">{t("ui.netBalanceDueCredit")}</span>
                    <span className="text-base font-black text-amber-900">{t("ui.p1Egp_2", { p1: formatNumberAr(st.balance) })}</span>
                  </div>
                </div>
              </div>

              {/* Tab Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setDetailsTab("statement")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      detailsTab === "statement"
                        ? "bg-slate-900 text-white shadow-xs"
                        : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <FileText size={14} />
                    {t("ui.statementAndMovementHistoryP1", { p1: formatNumberAr(st.entries.length) })}
                  </button>

                  {invList.length > 0 && (
                    <button
                      onClick={() => setDetailsTab("invoices")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        detailsTab === "invoices"
                          ? "bg-sky-600 text-white shadow-xs"
                          : "border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                      }`}
                    >
                      <Package size={14} />
                      {t("ui.purchaseAndMachineInvoicesP1", { p1: formatNumberAr(invList.length) })}
                    </button>
                  )}

                  <button
                    onClick={() => setDetailsTab("contact")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      detailsTab === "contact"
                        ? "bg-slate-900 text-white shadow-xs"
                        : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <Users size={14} />
                    {t("ui.detailsAndContactInformation")}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const html = buildSupplierStatementPrintHtml(
                        selected.name,
                        selected.company ?? null,
                        st,
                        new Date().toISOString(),
                        locale
                      );
                      // A hidden frame prints without a popup and leaves no
                      // empty tab behind.
                      void printHtmlDocument(html, t("common.print")).catch(() => toastError(t("common.printFailed")));
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                  >
                    <Printer size={13} />
                    {t("ui.printTheStatement")}
                  </button>
                </div>
              </div>

              {/* TAB 1: Statement Ledger */}
              {detailsTab === "statement" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5">
                      <span className="block text-[11px] font-semibold text-blue-700">{t("ui.totalInvoicesCredit")}</span>
                      <span className="text-base font-black text-blue-900">{t("ui.p1Egp_2", { p1: formatNumberAr(st.totalPurchases) })}</span>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5">
                      <span className="block text-[11px] font-semibold text-emerald-700">{t("ui.paidInCashAndPayments")}</span>
                      <span className="text-base font-black text-emerald-900">{t("ui.p1Egp_2", { p1: formatNumberAr(st.totalPaid) })}</span>
                    </div>
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5">
                      <span className="block text-[11px] font-semibold text-amber-700">{t("ui.netDueCredit")}</span>
                      <span className="text-base font-black text-amber-900">{t("ui.p1Egp_2", { p1: formatNumberAr(st.balance) })}</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                      <span className="block text-[11px] font-semibold text-slate-500">{t("ui.lastCashPayment")}</span>
                      <span className="text-sm font-bold text-slate-800">
                        {st.lastPaymentAmount ? t("ui.p1Egp", { p1: formatNumberAr(st.lastPaymentAmount) }) : "—"}
                      </span>
                      <span className="block text-[10px] text-slate-500">{st.lastPaymentDate || ""}</span>
                    </div>
                  </div>

                  <div className="max-h-[45vh] overflow-auto rounded-xl border border-gray-200">
                    <table className="w-full min-w-[650px] text-xs">
                      <thead className="sticky top-0 bg-slate-100 text-slate-800 border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2.5 text-start font-bold">{t("ui.date")}</th>
                          <th className="px-3 py-2.5 text-center font-bold">{t("ui.documentNumber")}</th>
                          <th className="px-3 py-2.5 text-start font-bold">{t("ui.movementType")}</th>
                          <th className="px-3 py-2.5 text-start font-bold">{t("ui.description")}</th>
                          <th className="px-3 py-2.5 text-end font-bold text-emerald-700">{t("ui.debitPaid")}</th>
                          <th className="px-3 py-2.5 text-end font-bold text-blue-700">{t("ui.creditDue")}</th>
                          <th className="px-3 py-2.5 text-end font-bold text-amber-800">{t("ui.runningBalance")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white">
                        {st.entries.map((e, idx) => (
                          <tr key={`${e.id}-${idx}`} className="hover:bg-slate-50">
                            <td className="whitespace-nowrap px-3 py-2 text-slate-700">{dateFmt(e.date)}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-center font-mono font-bold text-slate-900">{e.docNumber || "—"}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <span className={`inline-flex rounded px-2 py-0.5 text-[10px] font-semibold ${
                                e.debit > 0 ? "bg-emerald-100 text-emerald-800" : "bg-blue-100 text-blue-800"
                              }`}>
                                {e.docType || (e.kind === "PURCHASE" ? t("ui.purchaseInvoice_3") : t("ui.return"))}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-700 max-w-xs">{e.label}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-end font-bold text-emerald-700">
                              {e.debit > 0 ? t("ui.p1Egp", { p1: formatNumberAr(e.debit) }) : "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-end font-bold text-blue-700">
                              {e.credit > 0 ? t("ui.p1Egp", { p1: formatNumberAr(e.credit) }) : "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-end font-black text-amber-800">
                              {t("ui.p1Egp_2", { p1: formatNumberAr(e.runningBalance) })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 2: Invoices & Machine Breakdown */}
              {detailsTab === "invoices" && (
                <div className="space-y-3 max-h-[45vh] overflow-auto">
                  {invList.map((inv) => (
                    <div key={inv.invoiceNumber} className="rounded-xl border border-sky-200 bg-white p-3 shadow-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-sky-100 pb-2 gap-2">
                        <div>
                          <span className="font-bold text-xs text-slate-900">{t("ui.invoiceNumberP1", { p1: inv.invoiceNumber })}</span>
                          <span className="text-[11px] text-gray-500 ms-2">{inv.date}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {t("ui.totalP1Egp", { p1: formatNumberAr(inv.total) })}
                          </span>
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                            {t("ui.paidP1Egp_3", { p1: formatNumberAr(inv.cashPaid) })}
                          </span>
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-black text-amber-900">
                            {t("ui.creditP1Egp", { p1: formatNumberAr(inv.remainingDue) })}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-start text-xs">
                          <thead>
                            <tr className="bg-slate-50 text-slate-600 border-b border-gray-200">
                              <th className="py-1 px-2 text-center w-6">#</th>
                              <th className="py-1 px-2 text-start font-semibold">{t("ui.itemCode")}</th>
                              <th className="py-1 px-2 text-start font-semibold">{t("ui.itemModel")}</th>
                              <th className="py-1 px-2 text-center font-semibold">{t("ui.quantity")}</th>
                              <th className="py-1 px-2 text-end font-semibold">{t("ui.price")}</th>
                              <th className="py-1 px-2 text-end font-semibold">{t("ui.net")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {inv.items.map((item) => (
                              <tr key={item.index} className="hover:bg-slate-50/50">
                                <td className="py-1.5 px-2 text-center text-gray-400 font-mono">{item.index}</td>
                                <td className="py-1.5 px-2 font-mono text-gray-600">{item.code}</td>
                                <td className="py-1.5 px-2 font-bold text-slate-800">{item.name}</td>
                                <td className="py-1.5 px-2 text-center font-semibold">{item.quantity}</td>
                                <td className="py-1.5 px-2 text-end text-slate-600">{t("ui.p1Egp_2", { p1: formatNumberAr(item.unitPrice) })}</td>
                                <td className="py-1.5 px-2 text-end font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(item.total) })}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* TAB 3: Contact & Info */}
              {detailsTab === "contact" && (
                <div className="grid grid-cols-1 gap-3 text-xs text-slate-700 md:grid-cols-2 xl:grid-cols-3">
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.supplierName")}</span><span className="mt-1 block font-bold text-slate-800">{selected.name || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.company_3")}</span><span className="mt-1 block font-medium text-slate-800">{selected.company?.name || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.contact")}</span><span className="mt-1 block font-medium text-slate-800">{selected.contactName || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.phone")}</span><span className="mt-1 block font-medium text-slate-800" dir="ltr">{selected.phone || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.email")}</span><span className="mt-1 block font-medium text-slate-800" dir="ltr">{selected.email || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.address")}</span><span className="mt-1 block font-medium text-slate-800">{selected.address || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.taxRecord")}</span><span className="mt-1 block font-medium text-slate-800" dir="ltr">{selected.taxNumber || "—"}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.status")}</span><span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${selected.isActive ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>{selected.isActive ? t("ui.active") : t("ui.inactive")}</span></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-[11px] text-gray-500">{t("ui.created")}</span><span className="mt-1 block font-medium text-slate-800"><DateTimeCell value={selected.createdAt} /></span></div>
                </div>
              )}

              {/* Modal Footer Controls */}
              <div className="mt-4 flex flex-wrap items-center justify-between border-t border-gray-200 pt-3 gap-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      const s = selected;
                      setSelected(null);
                      openPaymentModal(s);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
                  >
                    <Wallet size={14} /> {t("ui.recordAPayment_2")}
                  </button>
                  <button onClick={() => { const s = selected; setSelected(null); openStatement(s.id); }} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-700">
                    <FileText size={14} /> {t("ui.openTheSeparateStatement")}
                  </button>
                  <button onClick={() => openEdit(selected)} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 transition hover:bg-blue-100">
                    <Pencil size={14} /> {t("common.edit")}
                  </button>
                  <button onClick={() => handleDelete(selected.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100">
                    <Trash2 size={14} /> {t("common.delete")}
                  </button>
                </div>
                <button onClick={() => setSelected(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50">
                  {t("common.close")}
                </button>
              </div>
            </div>
          );
        })()}
      </FormModal>

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
        <div className="w-full md:w-80 md:flex-none">
          <SearchInput
            value={search}
            onChange={(value) => { setSearch(value); setPage(1); }}
            placeholder={t("suppliers.searchPlaceholder")}
          />
          {/* A filtered list has to say how much it found. */}
          <span className="mt-1 block text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: stats.total })}</span>
        </div>
        <FilterSelect
          value={archivedFilter}
          onChange={(v) => { setArchivedFilter(v as "0" | "1" | "all"); setPage(1); }}
          options={[
            { value: "0", label: t("ui.activeOnly") },
            { value: "1", label: t("ui.archivedOnly") },
            { value: "all", label: t("ui.activeAndArchived") },
          ]}
          allLabel={t("ui.showArchived")}
          className="md:w-52"
        />
        {hasActiveFilters && (
          <button onClick={() => { setSearch(""); setCompanyFilter(""); setArchivedFilter("0"); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
            {t("common.resetFilters")}
          </button>
        )}
        <div className="flex gap-2 md:ms-auto mt-2 md:mt-0">
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
          <TablePrintButton page="suppliers" title={t("suppliers.title")} filename="suppliers" getRows={exportSuppliers} />
          <ExportButton filename="suppliers" getExport={exportSuppliers} disabled={total === 0} />
          <button
            onClick={() => setShowImport(true)}
            className="border border-blue-600 text-blue-700 hover:bg-blue-50 px-3 py-2 rounded-lg text-sm font-medium"
          >
            <Upload size={14} className="inline-block me-1" />{t("common.import")}
          </button>
        </div>
      </div>

        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={6} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : suppliers.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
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
                  <SortableTh label={t("suppliers.name")} field="name" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "name", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("suppliers.contactName")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("suppliers.phone")}</th>
                  <SortableTh label={t("suppliers.ordersCount")} field="ordersCount" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "ordersCount", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("suppliers.balanceDue")} field="balance" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "balance", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                {paged.map((supplier) => (
                  <tr key={supplier.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm font-semibold text-slate-900">
                      <button onClick={() => openDetails(supplier)} className="text-blue-700 hover:underline">
                        {supplier.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {supplier.company?.name || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600">{supplier.contactName || "—"}</td>
                    <td className="px-4 py-3 text-sm text-gray-600"><span dir="ltr">{supplier.phone || "—"}</span></td>
                    <td className="px-4 py-3 text-sm font-medium text-gray-700">
                      {supplier.ordersCount || supplier.purchaseOrders?.length || 0}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <span className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-bold ${
                        (supplier.balance || 0) > 0 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
                      }`}>
                        {t("ui.p1Egp_2", { p1: formatNumberAr((supplier.balance || 0)) })}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <button onClick={() => openPaymentModal(supplier)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100" title={t("ui.recordAPayment")}>
                          <Wallet size={14} />{t("ui.recordAPayment_2")}
                        </button>
                        <button onClick={() => openStatement(supplier.id)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("suppliers.statement")}>
                          <FileText size={14} />{t("suppliers.statement")}
                        </button>
                        <Link href={`/purchases?supplier=${supplier.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("ui.purchaseOrders")}>
                          {t("ui.theirPurchases")}
                        </Link>
                        <Link href={`/treasury?supplier=${supplier.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("ui.treasuryMovements")}>
                          {t("ui.theirTreasuryMovements")}
                        </Link>
                        <button onClick={() => openDetails(supplier)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.view")}>
                          <Eye size={14} />{t("common.view")}
                        </button>
                        {canEdit && <button onClick={() => openEdit(supplier)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.edit")}>
                          <Pencil size={14} />{t("common.edit")}
                        </button>}
                        {supplier.isActive === false ? (
                          <>
                            {canEdit && (
                              <button onClick={() => restoreSupplier(supplier)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100" title={t("ui.restore")}>
                                <RotateCcw size={14} />{t("ui.restore")}
                              </button>
                            )}
                            {canDelete && (
                              <button onClick={() => handleDelete(supplier.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("ui.deletePermanently")}>
                                <Trash2 size={14} />{t("ui.deletePermanently")}
                              </button>
                            )}
                          </>
                        ) : (
                          canDelete && <button onClick={() => handleDelete(supplier.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("common.delete")}>
                            <Trash2 size={14} />{t("common.delete")}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          currentPage={safePage}
          totalPages={totalPages}
          onPageChange={setPage}
          totalItems={total}
          pageSize={PAGE_SIZE}
        />
      </div>

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="suppliers"
        title={`${t("common.import")} — ${t("suppliers.title")}`}
        onImported={() => refresh({ force: true })}
      />

      {statementId && (() => {
        const s = suppliers.find((x) => x.id === statementId) || null;
        return s ? (
          <SupplierStatementModal
            open={!!s}
            onClose={() => setStatementId(null)}
            supplierId={s.id}
            supplierName={s.name}
            companyName={s.company?.name}
            orders={orders}
            returns={returns}
            payments={payments}
            openingBalance={Number(s.openingBalance ?? 0)}
            onRecordPayment={(id) => {
              const target = suppliers.find((x) => x.id === id);
              if (target) openPaymentModal(target);
            }}
          />
        ) : null;
      })()}

      {/* After the statement on purpose: both overlays share a z-index, so the
          later one paints on top. Rendered before it, the payment form opened
          underneath the statement and the button looked dead. */}
      <RecordSupplierPaymentModal
        open={showPaymentModal}
        onClose={() => {
          setShowPaymentModal(false);
          setPaymentSupplier(null);
        }}
        supplier={paymentSupplier}
        companies={companies}
        onSuccess={refresh}
      />
    </div>
  );
}
