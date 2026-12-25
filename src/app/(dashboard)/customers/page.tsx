"use client";

import SortableTh from "@/components/SortableTh";
import { arabicFieldError } from "@/lib/arabic-form-validation";
import { formatEgyptDateISO } from "@/lib/datetime";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { successMessage } from "@/lib/success-message";

import { useEffect, useRef, useState, useMemo } from "react";
import IntentLink from "@/components/IntentLink";
import { useRouter } from "next/navigation";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import { Camera, Pencil, Plus, RotateCcw, Save, Trash2, Upload, Wallet } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { buildExportPayload } from "@/lib/entity-columns";
import ImportDialog from "@/components/ImportDialog";
import { useConfirm, useToast } from "@/components/UIProvider";
import { usePermissions } from "@/components/PermissionsProvider";
import { useUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import { apiErrorMessage } from "@/lib/api-client";
import { useSaveOnce } from "@/lib/use-save-once";
import { newClientRequestId } from "@/lib/client-request-id";
import { fetchPhoneOwners } from "@/lib/phone-duplicate-client";
import { phoneDuplicateWarning } from "@/lib/phone-duplicate";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import RowAction from "@/components/RowAction";
import CustomerStatementModal from "@/components/CustomerStatementModal";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { isCreditUsedNote } from "@/lib/customer-credit";
import { NO_COMPANY_TAB, UNALLOCATED_TAB, balanceForCompanyTab, customerCompanyIds, sumCustomerCompanyTabs } from "@/lib/customer-company-tabs";
import { FormFieldError } from "@/components/FormFieldError";
import { clearFieldError, contactFieldErrors, fieldErrorsFrom, type FieldErrors } from "@/lib/contact-field-errors";
import { SIMILAR_NAME_STYLES, similarNameGroups } from "@/lib/customer-name-match";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { formatNumberAr } from "@/lib/format-number";
import DateField from "@/components/DateField";

const safeNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

interface CustomerLocation {
  id: string;
  name: string;
  address?: string | null;
  city?: string | null;
  governorate?: string | null;
  phone?: string | null;
  isActive?: boolean;
}

interface Company { id: string; name: string; nameAr?: string | null; isActive?: boolean; }

interface CustomerPayment {
  id: string;
  amount: number;
  paymentDate: string;
  notes?: string | null;
  companyId?: string | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
}

interface CustomerStats {
  totalRemaining: number;
  debtorsCount: number;
  creditCount: number;
  totalCredit: number;
}

const EMPTY_CUSTOMER_STATS: CustomerStats = { totalRemaining: 0, debtorsCount: 0, creditCount: 0, totalCredit: 0 };

interface Customer {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  governorate: string;
  taxNumber: string;
  creditLimit: number;
  paymentTerms: string;
  customerType: string;
  isActive: boolean;
  totalDebt: number;
  remainingDebt: number;
  lastPaymentDate: string | null;
  engineerId?: string | null;
  engineer?: { id: string; name: string } | null;
  notes?: string | null;
  locations: CustomerLocation[];
  /** Company ids the customer is registered in, sent with the list. */
  companyIds?: string[];
  payments?: CustomerPayment[];
  createdAt: string;
  machines?: { id: string; serialNumber: string; manufacturer?: string | null; model?: string | null; currentStatus: string }[];
  serviceRequests?: { id: string; requestNumber: string; status: string; priority: string; createdAt: string; machine?: { serialNumber: string } | null }[];
  contracts?: { id: string; contractNumber: string; status: string; endDate: string; value: number }[];
  orders?: { id: string; total: number; status: string; orderDate: string }[];
  ledgers?: { balance: number; companyId?: string | null }[];
  /** The companies the row belongs to, with their names, straight from the API. */
  companyNames?: { id: string; name: string }[];
}

const emptyForm = {
  name: "",
  companyId: "",
  companyIds: [] as string[],
  contactPerson: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  governorate: "",
  taxNumber: "",
  creditLimit: "",
  paymentTerms: "",
  customerType: "INDIVIDUAL",
  totalDebt: "",
  remainingDebt: "",
  engineerId: "",
  notes: "",
};

const TYPE_BADGES: Record<string, string> = {
  INDIVIDUAL: "bg-blue-100 text-blue-800",
  COMPANY: "bg-purple-100 text-purple-800",
};

const TYPE_LABELS = (t: TFn): Record<string, string> => ({
  INDIVIDUAL: t("ui.individual"),
  COMPANY: t("ui.company"),
});

export default function CustomersPage() {
  const { t, dir, locale } = useI18n();
  const router = useRouter();
  const { canAct } = usePermissions();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  // Every treasury picker names the owner, so a shared treasury is never read as
  // this company's own cash.
  const treasuryOwnerNames = useMemo(
    () => new Map(companies.map((c) => [c.id, c.nameAr || c.name])),
    [companies],
  );
  const [engineersList, setEngineersList] = useState<{ id: string; name: string }[]>([]);
  const urlParams = useUrlParams(["q"]);
  const [search, setSearchInput] = useSearchWithDefault(urlParams.q ?? "");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBalances, setEditingBalances] = useState<Record<string, number>>({});
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  // A refused field keeps its own line under the input until it is corrected.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  /**
   * The last refusal the list itself has to show. A toast fades; a customer
   * that would not delete and a reason nobody can read twice is the same as no
   * reason at all.
   */
  const [listNotice, setListNotice] = useState("");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<CustomerStats>(EMPTY_CUSTOMER_STATS);
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});
  const [tabsAll, setTabsAll] = useState(0);
  const [typeFilter, setTypeFilter] = useState("");
  // «الكل» keeps the archived rows in reach: a customer that was archived left
  // every list with no way back to it.
  const [archivedFilter, setArchivedFilter] = useState<"0" | "1" | "all">("0");
  /** "" = all customers, NO_COMPANY_TAB = no company, otherwise a company id. */
  const [companyTab, setCompanyTab] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [showLocForm, setShowLocForm] = useState(false);
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [locForm, setLocForm] = useState({ name: "", address: "", city: "", governorate: "", phone: "" });
  const [locError, setLocError] = useState("");
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [paymentDate, setPaymentDate] = useState(formatEgyptDateISO(new Date()));
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentCompanyId, setPaymentCompanyId] = useState("");
  const [paymentTreasuryId, setPaymentTreasuryId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [treasuryOptions, setTreasuryOptions] = useState<{ id: string; name: string; companyId: string | null }[]>([]);
  const [editingPayment, setEditingPayment] = useState<CustomerPayment | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const PAGE_SIZE = 25;
  // The order the whole list is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "createdAt", dir: "desc" });

  // The list is filtered, counted and paged on the server; a customer's ledgers
  // and payments load from /api/customers/[id] when one is opened.
  const buildCustomersUrl = (pageNumber: number, pageSize: number, forExport = false) => {
    const params = new URLSearchParams();
    params.set("page", String(pageNumber));
    params.set("pageSize", String(pageSize));
    if (forExport) params.set("export", "1");
    params.set("sort", sort.field);
    params.set("dir", sort.dir);
    if (search) params.set("q", search);
    if (typeFilter) params.set("type", typeFilter);
    if (companyTab) params.set("company", companyTab);
    params.set("archived", archivedFilter);
    return `/api/customers?${params.toString()}`;
  };

  const fetchCustomers = async () => {
    try {
      const [customersRes, companiesRes, engineersRes] = await Promise.all([
        fetch(buildCustomersUrl(page, PAGE_SIZE), { cache: "no-store" }),
        fetch("/api/companies", { cache: "no-store" }),
        fetch("/api/engineers/options", { cache: "no-store" }),
      ]);
      if (!customersRes.ok) {
        // A 500 still parses as JSON, so the response has to be checked or a
        // broken load falls through to the empty state.
        const failure = await customersRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        setCustomers([]);
        return;
      }
      const [customersData, companiesData, engineersData] = await Promise.all([
        customersRes.json(),
        companiesRes.json(),
        engineersRes.json(),
      ]);
      if (Array.isArray(customersData)) {
        setCustomers(customersData);
      } else {
        const list = customersData as {
          items?: Customer[];
          total?: number;
          stats?: CustomerStats;
          tabs?: { counts?: Record<string, number>; all?: number };
        } | null;
        setCustomers(Array.isArray(list?.items) ? list.items : []);
        setTotal(Number(list?.total) || 0);
        setStats(list?.stats ?? EMPTY_CUSTOMER_STATS);
        setTabCounts(list?.tabs?.counts ?? {});
        setTabsAll(Number(list?.tabs?.all) || 0);
      }
      setCompanies(Array.isArray(companiesData) ? companiesData : []);
      setEngineersList(Array.isArray(engineersData) ? engineersData.filter((e: { isActive?: boolean }) => e.isActive !== false) : []);
      setLoadError("");
    } catch {
      // Say the load failed instead of showing the empty-list state, which
      // reads as "there are no customers".
      setLoadError(t("common.loadFailed"));
      setCustomers([]);
      setCompanies([]);
      setEngineersList([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchCustomers, ["customers", "sales", "payments"]);

  // Mount goes through `refresh`, the same entry point the RefreshButton and
  // the event bus use, so there is only one fetch path to reason about.
  useEffect(() => {
    refresh();
  }, [refresh]);

  // A filter or page change is a new query, not a local slice.
  const firstFilterRun = useRef(true);
  useEffect(() => {
    if (firstFilterRun.current) {
      firstFilterRun.current = false;
      return;
    }
    void refresh();
  }, [search, typeFilter, companyTab, archivedFilter, page, sort.field, sort.dir, refresh]);

  const activeCompanies = useMemo(() => companies.filter((c) => c.isActive !== false), [companies]);

  const tabOptions = useMemo(
    () => [
      "",
      ...activeCompanies.map((company) => company.id),
      ...((tabCounts[NO_COMPANY_TAB] ?? 0) > 0 || companyTab === NO_COMPANY_TAB ? [NO_COMPANY_TAB] : []),
    ],
    [activeCompanies, tabCounts, companyTab],
  );

  const companyTabsTotal = useMemo(
    () => sumCustomerCompanyTabs(tabCounts, tabOptions),
    [tabCounts, tabOptions],
  );

  const filtered = customers;
  const hasActiveFilters = typeFilter !== "" || search !== "" || companyTab !== "" || archivedFilter !== "0";

  const resetFilters = () => {
    setSearchInput(null);
    setTypeFilter("");
    setCompanyTab("");
    setArchivedFilter("0");
    setPage(1);
  };

  // Bringing an archived customer back is one edit; the row stays where it is
  // until the list reloads, which is the moment the reader sees it again.
  const restoreCustomer = async (customer: Customer) => {
    const confirmed = await confirmAction({
      title: `${t("ui.restore")}: ${customer.name}`,
      message: t("ui.restoreP1ItComesBackTo", { p1: customer.name }),
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/customers/${customer.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("ui.p1WasRestored", { p1: customer.name }));
      await fetchCustomers();
      notifyDataChanged(["customers"]);
    } catch {
      toastError(t("common.error"));
    }
  };

  const companyName = (id: string | null | undefined): string => {
    if (!id) return "";
    const c = companies.find((x) => x.id === id);
    return c ? (c.nameAr || c.name) : id;
  };

  // Companies a customer is registered in (across all companies), for display.
  // The names come with the row: a reader whose account is tied to one company
  // only loads that company, so looking the id up in the loaded list printed
  // «company1» in his customers column.
  const customerCompanies = (customer: Customer): string[] => {
    const fromRow = (customer.companyNames ?? []).map((company) => company.name);
    const ids = customer.companyIds ?? customerCompanyIds(customer);
    const names = fromRow.length > 0 ? fromRow : ids.map((id) => companyName(id));
    return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar"));
  };

  const selectCompanyTab = (tab: string) => {
    setCompanyTab(tab);
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = customers;
  // Rows whose names collapse to the same normalized form share one highlight
  // colour, so a duplicate is visible without opening the row. Computed on the
  // rows on screen; the colours repeat after eight groups.
  const similarGroups = useMemo(
    () => similarNameGroups(paged.map((customer) => ({ id: customer.id, name: customer.name }))),
    [paged],
  );

  const exportCustomers = async () => {
    const rows: Customer[] = [];
    const exportPageSize = 1_000;
    for (let index = 0; index < 100; index += 1) {
      const res = await fetch(buildCustomersUrl(index + 1, exportPageSize, true), { cache: "no-store" });
      if (!res.ok) throw new Error(`Customer export request failed (${res.status})`);
      const body = (await res.json()) as { items?: Customer[]; total?: number } | null;
      if (!body || !Array.isArray(body.items) || typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0) {
        throw new Error("Invalid customer export response");
      }
      rows.push(...body.items);
      if (rows.length >= body.total) return exportRows(rows);
      if (body.items.length === 0) throw new Error("Incomplete customer export response");
    }
    throw new Error("Customer export exceeded its page limit");
  };

  // Same registry the importer reads, so a file this page exports imports back.
  // The company list and the last payment are prepared per row because they are
  // computed, not stored.
  const exportRows = (rows: Customer[]) =>
    buildExportPayload(
      "customers",
      rows.map((c) => ({
        ...c,
        __companies: customerCompanies(c).join(t("ui.listSeparator")),
        __lastPayment: formatEgyptDateISO(c.lastPaymentDate),
      })) as unknown as Record<string, unknown>[],
      locale === "en" ? "en" : "ar",
      { machine: t("products.machine"), sparePart: t("products.sparePart") },
      "customers",
    );

  useAutoAddForm(() => { setForm(emptyForm); setEditingId(null); setEditingBalances({}); setError(""); setShowForm(true); });

  const openCreate = () => {
    // The company list is already scoped to what this account may use, so a
    // single entry is their own company and is preselected; a reader with
    // several has to choose instead of the record landing somewhere unseen.
    setForm(companies.length === 1 ? { ...emptyForm, companyIds: [companies[0].id] } : emptyForm);
    setEditingId(null);
    setEditingBalances({});
    setError("");
    setShowForm(!showForm);
  };

  const openEdit = async (customer: Customer) => {
    setSelected(null);
    // The list no longer carries a customer's ledgers; the balances behind the
    // company checkboxes come from the detail route.
    let ledgers = customer.ledgers ?? [];
    if (!ledgers.length) {
      const res = await fetch(`/api/customers/${customer.id}`, { cache: "no-store" });
      const detail = (await res.json().catch(() => null)) as { ledgers?: { companyId?: string | null; balance: number }[] } | null;
      ledgers = detail?.ledgers ?? [];
    }
    const balances: Record<string, number> = {};
    for (const l of ledgers) {
      if (l.companyId) balances[l.companyId] = l.balance;
    }
    setEditingBalances(balances);
    setForm({
      name: customer.name,
      companyId: "",
      companyIds: ledgers.map((l) => l.companyId).filter((id): id is string => Boolean(id)),
      contactPerson: customer.contactPerson || "",
      phone: customer.phone || "",
      email: customer.email || "",
      address: customer.address || "",
      city: customer.city || "",
      governorate: customer.governorate || "",
      taxNumber: customer.taxNumber || "",
      creditLimit: String(customer.creditLimit || ""),
      paymentTerms: customer.paymentTerms || "",
      customerType: customer.customerType,
      totalDebt: String(customer.totalDebt || ""),
      remainingDebt: String(customer.remainingDebt || ""),
      engineerId: customer.engineerId || "",
      notes: customer.notes || "",
    });
    setEditingId(customer.id);
    setError("");
    setFieldErrors({});
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!form.name.trim()) {
      setError(arabicFieldError({ required: true, type: "text", label: t("customers.name"), value: form.name }) ?? t("common.required"));
      return;
    }
    // The phone and email rules answer here first, under the field they refuse.
    const contactErrors = contactFieldErrors({ phone: form.phone, email: form.email });
    if (Object.keys(contactErrors).length > 0) {
      setFieldErrors(contactErrors);
      setError("");
      return;
    }
    setFieldErrors({});
    // A number that is already on another card splits one person's debts over
    // two accounts, so the form names the owner before it saves. It warns and
    // never blocks: branches share a switchboard, and the office decides.
    const phoneOwners = await fetchPhoneOwners(form.phone, { customerId: editingId });
    if (phoneOwners.length) {
      const warning = phoneDuplicateWarning(form.phone, phoneOwners);
      if (!(await confirmAction(warning))) return;
    }
    setSaving(true);
    setError("");
    const wasCreate = !editingId;
    const savedId = editingId;
    try {
      const res = await fetch(editingId ? `/api/customers/${editingId}` : "/api/customers", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          companyId: form.companyId || undefined,
          creditLimit: form.creditLimit ? parseFloat(form.creditLimit) : 0,
          totalDebt: form.totalDebt ? parseFloat(form.totalDebt) : 0,
          remainingDebt: form.remainingDebt ? parseFloat(form.remainingDebt) : (form.totalDebt ? parseFloat(form.totalDebt) : 0),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // A route that names the field puts its refusal under that input.
        const named = fieldErrorsFrom(data);
        if (Object.keys(named).length > 0) {
          setFieldErrors(named);
          // Under the field AND in a toast: a field the dialog does not draw an
          // error slot for would otherwise swallow the refusal in silence.
          const first = Object.values(named)[0] ?? "";
          setError(first);
          if (first) toastError(first);
          return;
        }
        setError(apiErrorMessage(data, t));
        return;
      }
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
      // The list refreshes itself right away; the broadcast is for the other
      // screens. Waiting for the debounced auto-refresh left the saved row out
      // of the table for a few seconds after the success toast.
      // A new customer sorts into the list by creation, so a page other than
      // the first, or an active filter, can leave him off screen: land on the
      // first page so the row the toast just named is actually in view. An edit
      // keeps the page the user was reading.
      if (wasCreate) setPage(1);
      refresh({ force: true });
      // The drawer shows the record it was opened with, so an edit made while
      // it is open has to re-read it or the panel keeps the old values.
      if (!wasCreate && savedId && selected?.id === savedId) void openDetails(savedId);
      notifyDataChanged(["customers", "sales"]);
      // Name the document so the user knows what was saved and where it went.
      const savedName = data?.name || form.name || "";
      toastSuccess(
        savedName
          ? t("ui.savedP1TheCustomerP2", { p1: editingId ? t("ui.edit") : "", p2: savedName })
          : t("common.savedSuccessfully"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const customer = customers.find((item) => item.id === id);
    let detail = "";
    try {
      const chk = await fetch(`/api/customers/${id}?check=1`, { method: "DELETE" });
      const links = await chk.json().catch(() => null);
      if (chk.ok && links) {
        const parts: string[] = [];
        if (links.machines) parts.push(t("ui.p1Machines", { p1: links.machines }));
        if (links.contracts) parts.push(t("ui.p1Contracts", { p1: links.contracts }));
        if (links.serviceRequests) parts.push(t("ui.p1ServiceRequests", { p1: links.serviceRequests }));
        if (links.salesOrders) parts.push(t("ui.p1SalesInvoices", { p1: links.salesOrders }));
        if (links.settlements) parts.push(t("ui.p1Settlements", { p1: links.settlements }));
        if (parts.length) detail += t("ui.theCustomerIsLinkedTo", { p1: parts.join(t("ui.listSeparator")) });
        if (Math.abs(Number(links.remainingDebt) || 0) > 0.01) detail += t("ui.theCustomerSCurrentBalance", { p1: formatNumberAr(Number(links.remainingDebt)) });
      }
    } catch {
      // The delete itself still reports the real reason if the check fails.
    }
    if (!(await confirmAction({
      title: `${t("common.delete")}: ${customer?.name || id}`,
      message: `${t("common.deleteConfirm")}${detail}`,
    }))) return;

    const send = async (confirmBalance: boolean) => {
      // A delete that hangs is a button that does nothing, so the request gives
      // up and says so instead of spinning in silence.
      const res = await fetch(`/api/customers/${id}${confirmBalance ? "?confirmBalance=1" : ""}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.json().catch(() => null);
      return { res, body };
    };

    try {
      let { res, body } = await send(false);
      // The server asks a second time when the card still carries money: the
      // balance goes off the statement with the customer, so the question is
      // asked with the number in it. Without this the delete could never go
      // through from the screen — it was refused and the refusal was the only
      // thing that happened.
      if (!res.ok && body?.needsConfirmation) {
        const confirmed = await confirmAction({
          title: `${t("common.delete")}: ${customer?.name || id}`,
          message: apiErrorMessage(body, t),
          confirmLabel: t("common.delete"),
          dismissOnBackdrop: false,
        });
        if (!confirmed) return;
        ({ res, body } = await send(true));
      }
      if (!res.ok) {
        const message = apiErrorMessage(body, t);
        toastError(message);
        setListNotice(message);
        return;
      }
      setListNotice("");
      setSelected(null);
      refresh();
      notifyDataChanged(["customers", "sales"]);
      // Archived rather than deleted when live records remain: show the server's
      // reason so nobody believes the history disappeared.
      toastSuccess(
        body?.archived && body?.message
          ? body.message
          : successMessage({ action: "deleted", entity: "عميل", reference: customer?.name ?? null, locale }),
      );
    } catch (error) {
      toastError(
        error instanceof Error && error.name === "TimeoutError"
          ? t("ui.theServerDidNotAnswerInTime") 
          : t("common.error"),
      );
    }
  };

  const setField = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const toggleCompany = (companyId: string) => {
    setForm((prev) => {
      const has = prev.companyIds.includes(companyId);
      const next = has ? prev.companyIds.filter((id) => id !== companyId) : [...prev.companyIds, companyId];
      return { ...prev, companyIds: next };
    });
  };

  const openDetails = async (id: string) => {
    const res = await fetch(`/api/customers/${id}`);
    if (res.ok) setSelected(await res.json());
  };

  const openTests = async (customer: Customer) => {
    // The customer now has a dedicated page: every test, all machines, with the
    // filters and an inline add form. The modal used to open here and its table
    // only ever showed the latest test.
    router.push(`/customers/${customer.id}/tests`);
  };


  const resetLocForm = () => {
    setLocForm({ name: "", address: "", city: "", governorate: "", phone: "" });
    setEditingLocationId(null);
    setShowLocForm(false);
    setLocError("");
  };

  const openLocationCreate = () => {
    setLocForm({ name: "", address: "", city: "", governorate: "", phone: "" });
    setEditingLocationId(null);
    setShowLocForm(true);
    setLocError("");
  };

  const openLocationEdit = (loc: CustomerLocation) => {
    setLocForm({
      name: loc.name,
      address: loc.address || "",
      city: loc.city || "",
      governorate: loc.governorate || "",
      phone: loc.phone || "",
    });
    setEditingLocationId(loc.id);
    setShowLocForm(true);
    setLocError("");
  };

  const handleLocationSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!selected) return;
    setLocError("");
    if (!locForm.name.trim()) {
      setLocError(arabicFieldError({ required: true, type: "text", label: t("customers.locationName"), value: locForm.name }) ?? t("common.required"));
      return;
    }
    setSavingLocation(true);
    const res = await fetch(
      editingLocationId ? `/api/locations/${editingLocationId}` : `/api/customers/${selected.id}/locations`,
      {
        method: editingLocationId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(locForm),
      },
    );
    const data = await res.json().catch(() => null);
    setSavingLocation(false);
    if (!res.ok) {
      setLocError(apiErrorMessage(data, t));
      return;
    }
    resetLocForm();
    await openDetails(selected.id);
    notifyDataChanged(["customers"]);
  };

  const handleLocationDelete = async (locationId: string) => {
    if (!selected) return;
    if (!(await confirmAction({ message: t("customers.deleteLocationConfirm") }))) return;
    const res = await fetch(`/api/locations/${locationId}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setLocError(apiErrorMessage(data, t));
      return;
    }
    await openDetails(selected.id);
    notifyDataChanged(["customers"]);
  };

  const canViewDebts = canAct("customers", "viewDebts");
  const canRecordPayment = canAct("customers", "add");
  const canEditPayment = canAct("customers", "edit");
  const canDeletePayment = canAct("customers", "delete");
  const canEditCustomer = canAct("customers", "edit");
  const canDeleteCustomer = canAct("customers", "delete");
  // The statement routes require the `share` action, so the buttons follow it.
  const canShareStatement = canAct("customers", "share");

  const paymentDateInput = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return formatEgyptDateISO(new Date());
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(
      parsed.getDate(),
    ).padStart(2, "0")}`;
  };

  const openPaymentModal = (customer: Customer, payment?: CustomerPayment) => {
    setPaymentCustomer(customer);
    setEditingPayment(payment ?? null);
    setPaymentAmount(payment ? String(payment.amount) : "");
    setPaymentDate(payment ? paymentDateInput(payment.paymentDate) : formatEgyptDateISO(new Date()));
    setPaymentNotes(payment?.notes || "");
    // The payment belongs where the customer is registered, so the form starts
    // there instead of making the user pick the company before the treasury.
    // It stays editable for a customer who belongs to more than one company.
    setPaymentCompanyId(payment?.companyId || customer.companyIds?.[0] || "");
    setShowPaymentModal(true);
  };

  const getStatementToken = async (customer: Customer): Promise<string | null> => {
    try {
      const res = await fetch(`/api/customers/${customer.id}/statement-token`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.token) {
        toastError(apiErrorMessage(data, t));
        return null;
      }
      return data.token as string;
    } catch {
      toastError(t("common.error"));
      return null;
    }
  };

  const [statementCustomer, setStatementCustomer] = useState<{ id: string; name: string } | null>(null);
  // Deleting a payment moves money, so it goes through the same guarded dialog
  // the treasury uses: what will happen, and a reason that gets recorded.
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<{ customer: Customer; payment: CustomerPayment } | null>(null);
  const [deletePaymentBusy, setDeletePaymentBusy] = useState(false);
  const [deletePaymentError, setDeletePaymentError] = useState<string | null>(null);

  // Opens the in-app statement dialog. The old version opened a new tab after
  // an awaited fetch, which browsers block as a popup, so the button looked dead.
  const openStatement = (customer: Customer) => {
    setStatementCustomer({ id: customer.id, name: customer.name });
  };

  const copyStatementLink = async (customer: Customer) => {
    const token = await getStatementToken(customer);
    if (!token) return;
    const url = `${window.location.origin}/s/${encodeURIComponent(token)}`;
    try {
      await navigator.clipboard.writeText(url);
      toastSuccess(t("statement.linkCopied"));
    } catch {
      toastError(t("common.error"));
    }
  };

  // A payment is cash in, so the modal needs a treasury and a way the money
  // arrived: without both, the debt would drop and the treasury would not move.
  useEffect(() => {
    if (!showPaymentModal) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/treasury", { cache: "no-store" });
        const data = await res.json().catch(() => null);
        const list = Array.isArray(data) ? data : (data?.treasuries ?? []);
        if (!cancelled) {
          setTreasuryOptions(
            (list as { id: string; name: string; companyId: string | null }[]).map((tr) => ({
              id: tr.id,
              name: tr.name,
              companyId: tr.companyId ?? null,
            })),
          );
        }
      } catch {
        if (!cancelled) setTreasuryOptions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showPaymentModal]);

  /** One payment save at a time, synchronously. */
  const paymentSave = useSaveOnce();
  /** The id of the payment save in flight, so a repeat is the same attempt. */
  const paymentRequestId = useRef("");

  const handleRecordPayment = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!paymentCustomer) return;
    const amt = parseFloat(paymentAmount);
    if (!Number.isFinite(amt) || amt <= 0) { setPaymentError(t("ui.theAmountMustBeGreater")); return; }
    if (!paymentCompanyId) { setPaymentError(t("ui.chooseTheCompanyBeforeRecording")); return; }
    if (!paymentTreasuryId) { setPaymentError(t("ui.chooseTheTreasuryThatWill")); return; }
    if (!paymentMethod) { setPaymentError(t("ui.chooseThePaymentMethod")); return; }
    // A lock, not a state flag: three clicks in the same frame all read the old
    // `savingPayment`, so all three posted a payment.
    if (!paymentSave.begin()) return;
    setSavingPayment(true);
    try {
      const url = editingPayment
        ? `/api/customers/${paymentCustomer.id}/payments/${editingPayment.id}`
        : `/api/customers/${paymentCustomer.id}/payments`;
      // One id per save attempt: a double click, or a retry after a dropped
      // connection, is answered with the payment it already made instead of
      // taking the amount out of the customer's debt twice.
      const requestId = paymentRequestId.current || (paymentRequestId.current = newClientRequestId("custpay"));
      const res = await fetch(url, {
        method: editingPayment ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amt,
          paymentDate,
          notes: paymentNotes || undefined,
          companyId: paymentCompanyId,
          treasuryId: paymentTreasuryId,
          paymentMethod,
          ...(editingPayment ? {} : { clientRequestId: requestId }),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
      // The attempt is finished: the next payment is a new one.
      paymentRequestId.current = "";
      toastSuccess(editingPayment ? t("payments.updated") : t("payments.recorded"));
      const customerId = paymentCustomer.id;
      setShowPaymentModal(false);
      setPaymentCustomer(null);
      setEditingPayment(null);
      if (selected?.id === customerId) await openDetails(customerId);
      await fetchCustomers();
      notifyDataChanged(["customers", "payments", "sales", "companies", "notifications"]);
    } finally {
      setSavingPayment(false);
      paymentSave.end();
    }
  };

  const askDeletePayment = (customer: Customer, payment: CustomerPayment) => {
    setDeletePaymentError(null);
    setDeletePaymentTarget({ customer, payment });
  };

  const handleDeletePayment = async (reason: string) => {
    if (!deletePaymentTarget) return;
    const { customer, payment } = deletePaymentTarget;
    setDeletePaymentBusy(true);
    setDeletePaymentError(null);
    try {
      const res = await fetch(`/api/customers/${customer.id}/payments/${payment.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setDeletePaymentError(apiErrorMessage(data, t)); return; }
      setDeletePaymentTarget(null);
      toastSuccess(t("payments.deleted"));
      if (editingPayment?.id === payment.id) {
        setShowPaymentModal(false);
        setEditingPayment(null);
      }
      if (selected?.id === customer.id) await openDetails(customer.id);
      // The row carries «آخر دفعة»; without a refetch it keeps advertising the
      // payment that was just deleted until someone reloads the page.
      await fetchCustomers();
      notifyDataChanged(["customers", "payments", "sales", "companies", "notifications"]);
    } catch {
      setDeletePaymentError(t("common.error"));
    } finally {
      setDeletePaymentBusy(false);
    }
  };

  const date = (value: string) => value ? `${new Date(value).toLocaleDateString("en-GB")} ${new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "—";
  const dateOnly = (value: string | Date | null | undefined) => value ? new Date(value).toLocaleDateString("en-GB") : "—";
  const isOpen = (status: string) => !["RESOLVED", "CLOSED"].includes(status);

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${SECTION_THEME.receivables.border} ${SECTION_THEME.receivables.surface}`}>
        <div>
          <div className="flex items-center gap-2">
            <SectionIcon section="receivables" size="sm" />
            <p className="text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">ERP</p>
          </div>
          <h1 className="mt-1 min-w-0 text-xl font-bold break-words text-slate-900 sm:text-2xl lg:text-3xl">
            {t("customers.title")}{" "}
            {/* With a company tab on, the heading counts that tab's rows, not the
                whole customer list: the number beside the title has to match the
                table under it. */}
            <span
              className="mt-1 block text-sm font-medium whitespace-nowrap text-gray-400 sm:mt-0 sm:ms-1 sm:inline"
              title={companyTab ? t("ui.numberOfCustomersInThe") : companyTabsTotal !== tabsAll ? t("ui.someCustomersAreRecordedIn") : undefined}
            >
              ({formatNumberAr(companyTab ? total : tabsAll)})
            </span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <IntentLink
            href="/customers/balances"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-700 shadow-sm transition hover:bg-amber-100"
          >
            <Wallet size={16} />{t("customers.balancesBtn")}
          </IntentLink>
          <button
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
          >
            <Plus size={16} />{t("customers.addCustomer")}
          </button>
        </div>
      </div>

      {canViewDebts && (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className={`rounded-xl border p-3 ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border}`}>
          <p className="text-xs font-medium text-slate-600">{t("customers.statsTotalRemaining")}</p>
          {/* A failed load must not leave yesterday's totals standing over a
              table that says it could not load. */}
          <p className="mt-1 text-lg font-bold text-slate-900">{loadError ? "—" : t("ui.p1Egp", { p1: formatNumberAr(stats.totalRemaining) })}</p>
        </div>
        <div className={`rounded-xl border p-3 ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border}`}>
          <p className="text-xs font-medium text-slate-600">{t("customers.statsDebtors")}</p>
          <p className="mt-1 text-lg font-bold text-slate-900">{loadError ? "—" : formatNumberAr(stats.debtorsCount)}</p>
        </div>
        <div className={`rounded-xl border p-3 ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border}`}>
          <p className="text-xs font-medium text-slate-600">{t("customers.statsTotalCredit")}</p>
          <p className="mt-1 text-lg font-bold text-slate-900">
            {loadError ? "—" : stats.creditCount > 0 ? t("ui.p1EgpP2", { p1: formatNumberAr(stats.totalCredit), p2: formatNumberAr(stats.creditCount) }) : "—"}
          </p>
        </div>
      </div>
      )}

      {error && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="status">
          <span>{error}</span>
          <button onClick={() => setError("")} aria-label={t("common.close")} className="text-inherit">✕</button>
        </div>
      )}

      <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); }} title={editingId ? t("customers.editCustomer") : t("customers.addCustomer")} wide>
        <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="name" className="block text-sm font-medium text-slate-700">{t("customers.name")} <span className="text-rose-600">*</span></label>
            <input
              id="name"
              type="text"
              value={form.name}
              onChange={(e) => { setField("name", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "name")); }}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? "customer-name-error" : undefined}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
            {/* A refusal the route names has to land under the field it names.
                It used to be stored and never rendered, and the general error
                was cleared at the same time, so «حفظ» looked like a dead
                button. */}
            <FormFieldError id="customer-name-error" message={fieldErrors.name} />
            {!fieldErrors.name && error && !form.name.trim() && <p className="text-xs text-red-600" role="alert">{`اكتب «${t("customers.name")}»`}</p>}
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <label className="block text-sm font-medium text-slate-700">{t("customers.companies")}</label>
            <p className="text-xs text-slate-500">{t("customers.companiesHint")}</p>
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-gray-200 p-3 sm:grid-cols-2 lg:grid-cols-3">
              {companies.map((company) => {
                const checked = form.companyIds.includes(company.id);
                const bal = editingBalances[company.id] ?? 0;
                return (
                  <label
                    key={company.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${checked ? "border-sky-400 bg-sky-50" : "border-gray-200"}`}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggleCompany(company.id)} className="mt-0.5" />
                    <span>
                      <span className="block font-medium text-slate-800">{company.nameAr || company.name}</span>
                      {editingId && <span className="block text-xs text-slate-500">{t("ui.p1P2Egp_4", { p1: t("customers.balancePerCompany"), p2: formatNumberAr(bal) })}</span>}
                    </span>
                  </label>
                );
              })}
            </div>
            {editingId && <p className="text-xs text-amber-600">{t("customers.moveBlockedHint")}</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-contactPerson" className="block text-sm font-medium text-slate-700">{t("customers.contactPerson")}</label>
            <input id="customer-contactPerson" name="contactPerson" type="text" value={form.contactPerson} onChange={(e) => setField("contactPerson", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-phone" className="block text-sm font-medium text-slate-700">{t("customers.phone")} <span className="text-rose-600">*</span></label>
            <input id="customer-phone" name="phone" type="text" value={form.phone} onChange={(e) => { setField("phone", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "phone")); }} aria-invalid={Boolean(fieldErrors.phone)} aria-describedby={fieldErrors.phone ? "customer-phone-error" : undefined} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <FormFieldError id="customer-phone-error" message={fieldErrors.phone} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-email" className="block text-sm font-medium text-slate-700">{t("customers.email")}</label>
            <input id="customer-email" name="email" type="email" value={form.email} onChange={(e) => { setField("email", e.target.value); setFieldErrors((prev) => clearFieldError(prev, "email")); }} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "customer-email-error" : undefined} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <FormFieldError id="customer-email-error" message={fieldErrors.email} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-address" className="block text-sm font-medium text-slate-700">{t("customers.address")}</label>
            <input id="customer-address" name="address" type="text" value={form.address} onChange={(e) => setField("address", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-city" className="block text-sm font-medium text-slate-700">{t("customers.city")}</label>
            <input id="customer-city" name="city" type="text" value={form.city} onChange={(e) => setField("city", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-governorate" className="block text-sm font-medium text-slate-700">{t("customers.governorate")}</label>
            <input id="customer-governorate" name="governorate" type="text" value={form.governorate} onChange={(e) => setField("governorate", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-taxNumber" className="block text-sm font-medium text-slate-700">{t("customers.taxNumber")}</label>
            <input id="customer-taxNumber" name="taxNumber" type="text" value={form.taxNumber} onChange={(e) => setField("taxNumber", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-creditLimit" className="flex items-center gap-2 text-sm font-medium text-slate-700">
              {t("customers.creditLimit")}
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                {t("customers.creditLimitDisplayOnly")}
              </span>
            </label>
            <input id="customer-creditLimit" name="creditLimit" type="number" value={form.creditLimit} onChange={(e) => setField("creditLimit", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <p className="text-[11px] leading-5 text-gray-500">{t("customers.creditLimitHint")}</p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-paymentTerms" className="block text-sm font-medium text-slate-700">{t("customers.paymentTerms")}</label>
            <input id="customer-paymentTerms" name="paymentTerms" type="text" value={form.paymentTerms} onChange={(e) => setField("paymentTerms", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-type" className="block text-sm font-medium text-slate-700">{t("customers.type")}</label>
            <select id="customer-type" name="customerType" value={form.customerType} onChange={(e) => setField("customerType", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="INDIVIDUAL">{TYPE_LABELS(t).INDIVIDUAL}</option>
              <option value="COMPANY">{TYPE_LABELS(t).COMPANY}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-engineerId" className="block text-sm font-medium text-slate-700">{t("customers.engineer")}</label>
            <select id="customer-engineerId" name="engineerId" value={form.engineerId} onChange={(e) => setField("engineerId", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("customers.selectEngineer")}</option>
              {engineersList.map((eng) => (
                <option key={eng.id} value={eng.id}>{eng.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="customer-notes" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
            <textarea id="customer-notes" name="notes" value={form.notes} onChange={(e) => setField("notes", e.target.value)} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          {editingId && (
            <div className="space-y-1.5">
              <label htmlFor="totalDebtEgp" className="block text-sm font-medium text-slate-700">{t("ui.totalDebtEgp")}</label>
              <input id="totalDebtEgp" type="number" min="0" step="0.01" value={form.totalDebt} onChange={(e) => setField("totalDebt", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="0" />
              <p className="text-[11px] text-slate-500">{t("ui.editedFromHereOnlyTo")}</p>
            </div>
          )}
          {editingId && (
            <div className="space-y-1.5">
              <label htmlFor="remainingDebtEgp" className="block text-sm font-medium text-slate-700">{t("ui.remainingDebtEgp")}</label>
              <input id="remainingDebtEgp" type="number" min="0" step="0.01" value={form.remainingDebt} onChange={(e) => setField("remainingDebt", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="0" />
            </div>
          )}
          <div className="md:col-span-3 flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <FormModal open={!!selected} onClose={() => { setSelected(null); setShowLocForm(false); setLocError(""); }} title={selected ? selected.name : ""} wide>
        {selected && (
          <>
            <div className="mb-4 grid grid-cols-1 gap-3 text-sm text-slate-700 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.contactPerson")}</span><span className="mt-1 block font-medium text-slate-800">{selected.contactPerson || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.phone")}</span><span className="mt-1 block font-medium text-slate-800" dir="ltr">{selected.phone || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.email")}</span><span className="mt-1 block font-medium text-slate-800">{selected.email || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.engineer")}</span><span className="mt-1 block font-medium text-slate-800">{selected.engineer?.name || t("customers.noEngineer")}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 md:col-span-2"><span className="block text-xs text-gray-500">{t("common.notes")}</span><span className="mt-1 block font-medium text-slate-800">{selected.notes || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.address")}</span><span className="mt-1 block font-medium text-slate-800">{selected.address || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.city")}</span><span className="mt-1 block font-medium text-slate-800">{selected.city || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.governorate")}</span><span className="mt-1 block font-medium text-slate-800">{selected.governorate || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.taxNumber")}</span><span className="mt-1 block font-medium text-slate-800" dir="ltr">{selected.taxNumber || "—"}</span></div>
              {canViewDebts && (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.creditLimit")} <span className="text-[10px] text-gray-400">({t("customers.creditLimitDisplayOnly")})</span></span><span className="mt-1 block font-medium text-slate-800">{formatNumberAr(selected.creditLimit)}</span></div>
              )}
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.paymentTerms")}</span><span className="mt-1 block font-medium text-slate-800">{selected.paymentTerms || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("customers.type")}</span><span className={`mt-1 inline-flex rounded-full px-2 py-1 text-xs font-semibold ${TYPE_BADGES[selected.customerType] || ""}`}>{TYPE_LABELS(t)[selected.customerType] || selected.customerType}</span></div>
            </div>

            {/* Each of these lands on that customer's own rows, not the whole list. */}
            <div className="mb-4 flex flex-wrap gap-2">
              <IntentLink href={`/sales?customer=${selected.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                {t("ui.theirInvoices")}
              </IntentLink>
              <IntentLink href={`/returns?customer=${selected.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                {t("ui.theirReturns")}
              </IntentLink>
              <IntentLink href={`/treasury?customer=${selected.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                {t("ui.theirTreasuryMovements")}
              </IntentLink>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
              <Summary label={t("customers.machines")} value={selected.machines?.length || 0} />
              <Summary label={t("customers.openRequests")} value={selected.serviceRequests?.filter(r => isOpen(r.status)).length || 0} />
              <Summary label={t("customers.contracts")} value={selected.contracts?.filter(c => c.status === "ACTIVE").length || 0} />
              <Summary label={t("customers.sales")} value={selected.orders?.length || 0} />
              <Summary label={t("customers.outstandingBalance")} value={formatNumberAr(safeNum((selected.ledgers || []).reduce((total, ledger) => total + safeNum(ledger.balance), 0)))} />
            </div>

            {/* Debt & Payment Section */}
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-amber-800">{t("ui.customerAccount")}</h3>
                <div className="flex gap-2">
                  {canRecordPayment && (
                    <button onClick={() => openPaymentModal(selected)} className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-green-700">
                      {t("payments.recordTitle")}
                    </button>
                  )}
                  {canShareStatement && (
                    <button onClick={() => openStatement(selected)} className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-700" title={t("statement.openStatement")}>
                      {t("statement.openStatement")}
                    </button>
                  )}
                  {canShareStatement && (
                    <button onClick={() => copyStatementLink(selected)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("statement.copyLink")}>
                      {t("statement.copyLink")}
                    </button>
                  )}
                </div>
              </div>
              {canViewDebts && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 mb-3">
                <div className="rounded-lg bg-white p-3 border border-amber-200">
                  <span className="block text-xs text-gray-500">{t("ui.totalDebt")}</span>
                  <span className="mt-1 block text-lg font-bold text-slate-800">{t("ui.p1Egp_2", { p1: formatNumberAr(safeNum(selected.totalDebt)) })}</span>
                </div>
                <div className="rounded-lg bg-white p-3 border border-amber-200">
                  <span className="block text-xs text-gray-500">{safeNum(selected.remainingDebt) < 0 ? t("customers.underAccount") : t("ui.remaining_2")}</span>
                  <span className={`mt-1 block text-lg font-bold ${safeNum(selected.remainingDebt) > 0 ? "text-red-600" : "text-green-600"}`}>
                    {formatNumberAr(safeNum(selected.remainingDebt) < 0 ? Math.abs(safeNum(selected.remainingDebt)) : safeNum(selected.remainingDebt))} {t("ui.egp")}
                  </span>
                </div>
                <div className="rounded-lg bg-white p-3 border border-amber-200">
                  <span className="block text-xs text-gray-500">{t("ui.lastPayment")}</span>
                  {selected.payments?.[0] ? (
                    <div className="mt-1">
                      <span className="block text-lg font-bold text-emerald-700">
                        {t("ui.p1Egp_2", { p1: formatNumberAr(selected.payments[0].amount) })}
                      </span>
                      <span className="text-xs text-gray-500 font-medium" dir="ltr">
                        {dateOnly(selected.payments[0].paymentDate)}
                      </span>
                    </div>
                  ) : (
                    <span className="mt-1 block text-sm font-medium text-slate-800">
                      {selected.lastPaymentDate ? dateOnly(selected.lastPaymentDate) : "—"}
                    </span>
                  )}
                </div>
              </div>
              )}
              {selected.remainingDebt > 0 && selected.totalDebt > 0 && (
                <div className="mb-3">
                  <div className="flex justify-between text-xs text-gray-500 mb-1">
                    <span>{t("ui.settled_2")}</span>
                    <span>{Math.round(((selected.totalDebt - selected.remainingDebt) / selected.totalDebt) * 100)}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-gray-200">
                    <div className="h-2 rounded-full bg-green-500" style={{ width: `${Math.min(100, ((selected.totalDebt - selected.remainingDebt) / selected.totalDebt) * 100)}%` }} />
                  </div>
                </div>
              )}
              {selected.payments && selected.payments.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-amber-700 mb-2">{t("payments.history")} ({formatNumberAr(selected.payments.length)})</h4>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {selected.payments.map((p) => {
                      const locked = isCreditUsedNote(p.notes);
                      return (
                        <div key={p.id} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs border border-amber-100">
                          <span className="shrink-0 whitespace-nowrap text-gray-600">{date(p.paymentDate)}</span>
                          <span className="shrink-0 whitespace-nowrap font-bold text-green-700">{t("ui.p1Egp_3", { p1: formatNumberAr(p.amount) })}</span>
                          {p.company && <span className="hidden max-w-[100px] truncate text-blue-600 sm:inline">{p.company.nameAr || p.company.name}</span>}
                          {p.notes && <span className="min-w-0 flex-1 truncate text-gray-400" title={p.notes}>{p.notes}</span>}
                          {locked && (
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500" title={t("payments.lockedHint")}>
                              {t("payments.locked")}
                            </span>
                          )}
                          {!locked && (canEditPayment || canDeletePayment) && (
                            <div className="flex shrink-0 items-center gap-1">
                              {canEditPayment && (
                                <RowAction
                                  label={t("payments.edit")}
                                  icon={<Pencil size={13} />}
                                  onClick={() => openPaymentModal(selected, p)}
                                  tone="primary"
                                />
                              )}
                              {canDeletePayment && (
                                <RowAction
                                  label={t("payments.delete")}
                                  icon={<Trash2 size={13} />}
                                  onClick={() => askDeletePayment(selected, p)}
                                  tone="danger"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {selected.remainingDebt === 0 && selected.totalDebt > 0 && (
                <div className="rounded-lg bg-green-100 p-2 text-center text-sm font-semibold text-green-700">
                  {t("ui.paidInFull_3")}
                </div>
              )}
              {selected.remainingDebt < 0 && (
                <div className="rounded-lg bg-emerald-100 p-2 text-center text-sm font-semibold text-emerald-700">
                  {t("ui.p1P2EgpP3", { p1: t("customers.creditAvailable"), p2: formatNumberAr(Math.abs(selected.remainingDebt)), p3: t("customers.creditHint") })}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-slate-900">{t("customers.locations")}</h3>
                {!showLocForm && (
                  <button onClick={openLocationCreate} className="border border-blue-600 text-blue-700 hover:bg-blue-50 px-3 py-1.5 rounded-lg text-sm font-medium">
                    + {t("customers.addLocation")}
                  </button>
                )}
              </div>

              {locError && (
                <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{locError}</div>
              )}

              {showLocForm && (
                <form onSubmit={handleLocationSubmit} noValidate className="mb-4 grid grid-cols-1 md:grid-cols-3 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
                  <div>
                    <label htmlFor="locationName" className="mb-1 block text-sm font-medium">{t("customers.locationName")}</label>
                    <input id="locationName" type="text" value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required />
                    {locError && !locForm.name.trim() && <p className="text-xs text-red-600" role="alert">{`اكتب «${t("customers.locationName")}»`}</p>}
                  </div>
                  <div>
                    <label htmlFor="address" className="mb-1 block text-sm font-medium">{t("customers.address")}</label>
                    <input id="address" type="text" value={locForm.address} onChange={(e) => setLocForm({ ...locForm, address: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label htmlFor="phone" className="mb-1 block text-sm font-medium">{t("customers.phone")}</label>
                    <input id="phone" type="text" dir="ltr" value={locForm.phone} onChange={(e) => setLocForm({ ...locForm, phone: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label htmlFor="city" className="mb-1 block text-sm font-medium">{t("customers.city")}</label>
                    <input id="city" type="text" value={locForm.city} onChange={(e) => setLocForm({ ...locForm, city: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label htmlFor="governorate" className="mb-1 block text-sm font-medium">{t("customers.governorate")}</label>
                    <input id="governorate" type="text" value={locForm.governorate} onChange={(e) => setLocForm({ ...locForm, governorate: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div className="flex items-end justify-end gap-2">
                    <button type="button" onClick={resetLocForm} className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100">{t("common.cancel")}</button>
                    <SubmitButton loading={savingLocation} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
                  </div>
                </form>
              )}

              {selected.locations.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("customers.locationName")}</th>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("customers.address")}</th>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("customers.city")}</th>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("customers.governorate")}</th>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("customers.phone")}</th>
                        <th className="px-4 py-2 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {selected.locations.map((loc) => (
                        <tr key={loc.id} className={loc.isActive === false ? "opacity-50" : ""}>
                          <td className="px-4 py-2 font-medium">{loc.name}{loc.isActive === false && ` (${t("common.inactive")})`}</td>
                          <td className="px-4 py-2">{loc.address || "—"}</td>
                          <td className="px-4 py-2">{loc.city || "—"}</td>
                          <td className="px-4 py-2">{loc.governorate || "—"}</td>
                          <td className="px-4 py-2"><span dir="ltr">{loc.phone || "—"}</span></td>
                          <td className="px-4 py-2">
                            <div className="flex gap-2">
                              <button onClick={() => openLocationEdit(loc)} className="text-blue-600 hover:text-blue-800"><Pencil size={14} className="inline-block me-1" />{t("common.edit")}</button>
                              {loc.isActive !== false && (
                                <button onClick={() => handleLocationDelete(loc.id)} className="text-red-600 hover:text-red-800"><Trash2 size={14} className="inline-block me-1" />{t("common.delete")}</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                !showLocForm && <p className="text-sm text-gray-400">{t("customers.noLocations")}</p>
              )}
            </div>

            <div className="grid gap-4 mt-5 lg:grid-cols-2">
              <CustomerPanel title={t("customers.machines")}>
                {selected.machines?.length ? selected.machines.map(machine => <div key={machine.id} className="flex justify-between border-b border-gray-100 py-2 text-sm"><IntentLink href={`/machines?serial=${encodeURIComponent(machine.serialNumber)}`} className="font-mono font-medium text-blue-600 hover:underline">{machine.serialNumber}</IntentLink><span>{[machine.manufacturer, machine.model].filter(Boolean).join(" ") || "—"} · {machine.currentStatus}</span></div>) : <p className="text-sm text-gray-400">{t("common.noData")}</p>}
              </CustomerPanel>
              <CustomerPanel title={t("customers.serviceHistory")}>
                {selected.serviceRequests?.length ? selected.serviceRequests.slice(0, 6).map(request => <div key={request.id} className="flex justify-between border-b border-gray-100 py-2 text-sm"><IntentLink href={`/service-requests?focus=${request.id}`} className="font-medium text-blue-600 hover:underline">{request.requestNumber}</IntentLink><span>{request.machine?.serialNumber || "—"} · {request.status} · {date(request.createdAt)}</span></div>) : <p className="text-sm text-gray-400">{t("common.noData")}</p>}
              </CustomerPanel>
              <CustomerPanel title={t("customers.contracts")}>
                {selected.contracts?.length ? selected.contracts.map(contract => <div key={contract.id} className="flex justify-between border-b border-gray-100 py-2 text-sm"><IntentLink href={`/contracts?focus=${contract.id}`} className="font-medium text-blue-600 hover:underline">{contract.contractNumber}</IntentLink><span>{contract.status} · {date(contract.endDate)}</span></div>) : <p className="text-sm text-gray-400">{t("common.noData")}</p>}
              </CustomerPanel>
              <CustomerPanel title={t("customers.sales")}>
                {selected.orders?.length ? selected.orders.slice(0, 6).map(order => <div key={order.id} className="flex justify-between border-b border-gray-100 py-2 text-sm"><span>{date(order.orderDate)}</span><span>{formatNumberAr(order.total)} · {order.status}</span></div>) : <p className="text-sm text-gray-400">{t("common.noData")}</p>}
              </CustomerPanel>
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

      {listNotice && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>{listNotice}</span>
          <button type="button" onClick={() => setListNotice("")} className="shrink-0 text-rose-500 hover:text-rose-700" aria-label={t("common.close")}>✕</button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Customers are one shared list across the three companies (client
            decision, 21/12): the company is recorded on the movement, not on the
            customer, so there are no company tabs and no «بدون شركة» bucket. The
            statement still splits by company. */}
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput
              value={search}
              onChange={setSearchInput}
              placeholder={t("customers.searchPlaceholder")}
            />
            {/* A filtered list has to say how much it found. */}
            <span className="mt-1 block text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: total })}</span>
          </div>
          <FilterSelect
            value={typeFilter}
            onChange={(v) => { setTypeFilter(v); setPage(1); }}
            options={[
              { value: "INDIVIDUAL", label: TYPE_LABELS(t).INDIVIDUAL },
              { value: "COMPANY", label: TYPE_LABELS(t).COMPANY },
            ]}
            allLabel={`${t("customers.typeFilter")} — ${t("common.all")}`}
            className="md:w-44"
          />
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
            <button onClick={resetFilters} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex gap-2 md:ms-auto mt-2 md:mt-0">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="customers" title={t("customers.title")} filename="customers" getRows={exportCustomers} />
            <ExportButton filename="customers" getExport={exportCustomers} disabled={total === 0} />
            <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 border border-gray-300 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 transition hover:bg-gray-50">
              <Upload size={14} />{t("common.import")}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={8} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : customers.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px]">
              <thead className="bg-gray-50">
                <tr>
                  <SortableTh label={t("customers.name")} field="name" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "name", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.phone")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.companies")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.engineer")}</th>
                  {canViewDebts && (
                    <>
                  <SortableTh label={t("ui.totalDebt")} field="totalDebt" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "totalDebt", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("ui.remaining_2")} field="remainingDebt" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "remainingDebt", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                    </>
                  )}
                  <SortableTh label={t("ui.lastPayment")} field="lastPaymentDate" current={sort} dateFields={["lastPaymentDate"]} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "lastPaymentDate", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
              {paged.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {paged.map((customer) => (
                  <tr key={customer.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => openDetails(customer.id)}>
                    <td className="px-4 py-3 text-sm font-medium">
                      <button onClick={() => openDetails(customer.id)} className="text-blue-700 hover:underline">
                        {customer.name}
                      </button>
                      {customer.isActive === false && (
                        <span className="ms-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          {t("ui.archivedBadge")}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {(() => {
                        const group = similarGroups.get(customer.id);
                        const style = group === undefined ? "" : `rounded border-s-4 px-1.5 py-0.5 ${SIMILAR_NAME_STYLES[group]}`;
                        return <span dir="ltr" className={style}>{customer.phone || "—"}</span>;
                      })()}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {(() => {
                        const comps = customerCompanies(customer);
                        if (comps.length === 0) return <span className="text-gray-400">—</span>;
                        return (
                          <div className="flex flex-wrap gap-1">
                            {comps.map((name) => (
                              <span key={name} className="inline-flex rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700">{name}</span>
                            ))}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 text-sm">{customer.engineer?.name ? (<span className="inline-flex rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">{customer.engineer.name}</span>) : (<span className="text-gray-400">—</span>)}</td>
                    {canViewDebts && (
                    <td className="px-4 py-3 text-sm font-medium">{safeNum(customer.totalDebt) > 0 ? t("ui.p1Egp", { p1: formatNumberAr(safeNum(customer.totalDebt)) }) : "—"}</td>
                    )}
                    {canViewDebts && (
                    <td className="px-4 py-3 text-sm">
                      {(() => {
                        // On a company tab the figure is that company's balance,
                        // not the customer's total across companies he is in.
                        const scoped = Boolean(companyTab) && companyTab !== NO_COMPANY_TAB && companyTab !== UNALLOCATED_TAB;
                        const balance = scoped ? balanceForCompanyTab(customer, companyTab) : safeNum(customer.remainingDebt);
                        if (balance === 0) return "—";
                        return (
                          <span
                            className={`inline-flex items-center gap-1.5 ${balance > 0 ? "font-semibold text-red-600" : "font-semibold text-green-600"}`}
                            title={scoped ? t("ui.theCustomerSBalanceIn", { p1: companyName(companyTab) }) : t("ui.theCustomerSTotalBalance")}
                          >
                            {balance > 0 ? (
                              <>{t("ui.p1Egp_2", { p1: formatNumberAr(balance) })}</>
                            ) : (
                              <>
                                <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-700">{t("customers.underAccount")}</span>
                                {t("ui.p1Egp_2", { p1: formatNumberAr(Math.abs(balance)) })}
                              </>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    )}
                    <td className="px-4 py-3 text-sm">
                      {customer.lastPaymentDate ? (
                        <span className="text-xs font-medium text-slate-500" dir="ltr">
                          {dateOnly(customer.lastPaymentDate)}
                        </span>
                      ) : (
                        <span className="text-slate-300 font-medium">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                        {canRecordPayment && (
                          <button onClick={() => openPaymentModal(customer)} className="inline-flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-xs font-medium text-green-700 transition hover:bg-green-100" title={t("payments.recordTitle")}>
                            {t("payments.recordTitle")}
                          </button>
                        )}
                        <button onClick={() => openTests(customer)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("copierTests.customerTestsSubtitle")}>
                          <Camera size={14} />{t("copierTests.title")}
                        </button>
                        {canShareStatement && (
                          <button onClick={() => openStatement(customer)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("statement.openStatement")}>
                            {t("ui.statement")}
                          </button>
                        )}
                        <button onClick={() => openDetails(customer.id)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                          {t("common.view")}
                        </button>
                        {canEditCustomer && (
                          <button onClick={() => openEdit(customer)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.edit")}>
                            <Pencil size={14} />{t("common.edit")}
                          </button>
                        )}
                        {customer.isActive === false ? (
                          <>
                            {canEditCustomer && (
                              <button onClick={() => restoreCustomer(customer)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100" title={t("ui.restore")}>
                                <RotateCcw size={14} />{t("ui.restore")}
                              </button>
                            )}
                            {canDeleteCustomer && (
                              <button onClick={() => handleDelete(customer.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("ui.deletePermanently")}>
                                <Trash2 size={14} />{t("ui.deletePermanently")}
                              </button>
                            )}
                          </>
                        ) : (
                          canDeleteCustomer && (
                            <button onClick={() => handleDelete(customer.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("common.delete")}>
                              <Trash2 size={14} />{t("common.delete")}
                            </button>
                          )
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
          showSummaryWhenSinglePage
        />
      </div>

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="customers"
        title={`${t("common.import")} — ${t("customers.title")}`}
        onImported={refresh}
      />

      <FormModal
        open={showPaymentModal}
        onClose={() => {
          // A backdrop click or Escape while the save is in flight used to close
          // the dialog with no message, and the payment looked like it had been
          // swallowed. The dialog now waits for the request to finish.
          if (savingPayment) return;
          setShowPaymentModal(false);
          setPaymentCustomer(null);
          setEditingPayment(null);
        }}
        title={editingPayment ? `${t("payments.editTitle")} — ${paymentCustomer?.name || ""}` : `${t("payments.recordTitle")} — ${paymentCustomer?.name || ""}`}
      >
        <form onSubmit={handleRecordPayment} noValidate className="space-y-4">
          {editingPayment && (
            <p className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs text-blue-700">
              {t("payments.editHint")}
            </p>
          )}
          {paymentCustomer && safeNum(paymentCustomer.totalDebt) > 0 && (
            <div className="rounded-lg bg-gray-50 p-3 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">{t("ui.totalDebt_2")}</span><span className="font-medium">{t("ui.p1Egp_2", { p1: formatNumberAr(safeNum(paymentCustomer.totalDebt)) })}</span></div>
              <div className="flex justify-between">
                <span className="text-gray-500">{safeNum(paymentCustomer.remainingDebt) < 0 ? t("customers.underAccount") : t("ui.remaining")}</span>
                <span className={`font-bold ${safeNum(paymentCustomer.remainingDebt) > 0 ? "text-red-600" : "text-green-600"}`}>
                  {formatNumberAr(safeNum(paymentCustomer.remainingDebt) < 0 ? Math.abs(safeNum(paymentCustomer.remainingDebt)) : safeNum(paymentCustomer.remainingDebt))} {t("ui.egp")}
                </span>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="company_3" className="block text-sm font-medium text-slate-700">{t("ui.company_3")}</label>
            <select id="company_3" value={paymentCompanyId} onChange={(e) => setPaymentCompanyId(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("ui.chooseTheCompany_3")}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="theTreasuryThatWillReceive" className="block text-sm font-medium text-slate-700">{t("ui.theTreasuryThatWillReceive")}</label>
            <select id="theTreasuryThatWillReceive" value={paymentTreasuryId} onChange={(e) => { setPaymentTreasuryId(e.target.value); setPaymentError(""); }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("ui.chooseTheTreasury_2")}</option>
              {treasuryOptions
                .filter((tr) => !paymentCompanyId || tr.companyId === paymentCompanyId || tr.companyId === null)
                .map((tr) => (
                  <option key={tr.id} value={tr.id}>{treasuryOptionLabel(tr, treasuryOwnerNames)}</option>
                ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="paymentMethod_2" className="block text-sm font-medium text-slate-700">{t("ui.paymentMethod_2")}</label>
            <select id="paymentMethod_2" value={paymentMethod} onChange={(e) => { setPaymentMethod(e.target.value); setPaymentError(""); }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("ui.chooseThePaymentMethod")}</option>
              <option value="كاش">{t("ui.cash_4")}</option>
              <option value="تحويل بنكي">{t("ui.bankTransfer")}</option>
              <option value="شيك">{t("ui.cheque")}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="amount_3" className="block text-sm font-medium text-slate-700">{t("ui.amount_3")}</label>
            <input id="amount_3" type="number" min="0.01" step="0.01" value={paymentAmount} onChange={(e) => { setPaymentAmount(e.target.value); setPaymentError(""); }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="0.00" required aria-invalid={Boolean(paymentError)} />
            {paymentError && <p className="text-xs text-red-600" role="alert">{paymentError}</p>}
            {paymentCustomer && paymentAmount && (
              (() => {
                const remainingBefore = paymentCustomer.remainingDebt + (editingPayment ? Number(editingPayment.amount) || 0 : 0);
                const after = remainingBefore - parseFloat(paymentAmount || "0");
                if (after > 0) {
                  return <p className="text-xs text-gray-500">{t("ui.remainingAfterThePaymentP1", { p1: formatNumberAr(after) })}</p>;
                }
                if (after < 0) {
                  return (
                    <p className="rounded-lg bg-emerald-50 px-2 py-1.5 text-xs font-semibold text-emerald-700">
                      {t("ui.p1P2Egp_4", { p1: t("customers.creditHint"), p2: formatNumberAr(Math.abs(after)) })}
                    </p>
                  );
                }
                return <p className="text-xs text-green-600">{t("ui.theWholeDebtWasSettled")}</p>;
              })()
            )}
            {paymentCustomer && <p className="text-xs text-gray-400">{t("customers.paymentExcessHint")}</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="paymentDate_2" className="block text-sm font-medium text-slate-700">{t("ui.paymentDate_2")}</label>
            <DateField id="paymentDate_2" value={paymentDate} onChange={(iso) => setPaymentDate(iso)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="notes" className="block text-sm font-medium text-slate-700">{t("ui.notes")}</label>
            <input id="notes" type="text" value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder={t("ui.optional")} />
          </div>
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {editingPayment && paymentCustomer && canDeletePayment && (
                <button
                  type="button"
                  onClick={() => askDeletePayment(paymentCustomer, editingPayment)}
                  disabled={savingPayment}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-600 transition hover:bg-red-100 disabled:opacity-60"
                >
                  <Trash2 size={15} />{t("payments.delete")}
                </button>
              )}
            </div>
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => { setShowPaymentModal(false); setPaymentCustomer(null); setEditingPayment(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
              <SubmitButton loading={savingPayment} label={editingPayment ? t("payments.saveEdit") : t("payments.recordTitle")} loadingLabel={editingPayment ? t("payments.updating") : t("common.saving")} className="bg-green-600 hover:bg-green-700 text-white"><Save size={16} /></SubmitButton>
            </div>
          </div>
        </form>
      </FormModal>
      {statementCustomer && (
        <CustomerStatementModal customerId={statementCustomer.id} customerName={statementCustomer.name} onClose={() => setStatementCustomer(null)} />
      )}

      <GuardedDeleteDialog
        open={Boolean(deletePaymentTarget)}
        title={t("ui.deletePaymentP1", { p1: deletePaymentTarget ? t("ui.forP1Egp", { p1: formatNumberAr(deletePaymentTarget.payment.amount) }) : "" })}
        subject={deletePaymentTarget ? `${deletePaymentTarget.customer.name} — ${new Date(deletePaymentTarget.payment.paymentDate).toLocaleDateString("en-GB")}` : undefined}
        consequences={[
          t("ui.thePaymentWillBeRemoved"),
          t("ui.theAmountGoesBackOnto"),
          // The amount and the treasury are named: «سند عكسي» alone does not
          // say how much moves or where.
          deletePaymentTarget?.payment.company
            ? t("ui.aReversingVoucherForP1InTheTreasuryOfP2", {
                p1: formatNumberAr(Number(deletePaymentTarget.payment.amount ?? 0)),
                p2:
                  deletePaymentTarget.payment.company.nameAr ||
                  deletePaymentTarget.payment.company.name,
              })
            : t("ui.ifThePaymentWasRecorded"),
          t("ui.theAllocationOfThePayment"),
        ]}
        confirmLabel={t("ui.confirmDeletingThePayment")}
        busyLabel={t("ui.deleting")}
        placeholder={t("ui.writeTheReasonForDeleting_2")}
        busy={deletePaymentBusy}
        error={deletePaymentError}
        onCancel={() => {
          if (deletePaymentBusy) return;
          setDeletePaymentTarget(null);
          setDeletePaymentError(null);
        }}
        onConfirm={(reason) => void handleDeletePayment(reason)}
      />
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string | number }) {
  const shown = typeof value === "number" ? formatNumberAr(value) : value;
  return <div className="rounded-lg bg-gray-50 border border-gray-200 p-3"><p className="text-xs text-gray-500">{label}</p><p className="mt-1 text-lg font-bold text-slate-900">{shown}</p></div>;
}

function CustomerPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-xl border border-gray-200 p-4"><h3 className="mb-2 font-semibold text-sm">{title}</h3>{children}</section>;
}
