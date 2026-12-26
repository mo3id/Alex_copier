"use client";

import { formatEgyptDateISO } from "@/lib/datetime";
import { arabicFieldError } from "@/lib/arabic-form-validation";
import { formatNumberAr } from "@/lib/format-number";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { isFullAccessRole } from "@/lib/permissions";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useSessionUser } from "@/components/SessionUserProvider";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import { CheckCircle2, ClipboardList, Pencil, Save, Trash2, TriangleAlert, X } from "lucide-react";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { DateTimeCell } from "@/components/DateTimeCell";
import { useUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import FormModal from "@/components/FormModal";
import StatsCards from "@/components/StatsCards";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import { useConfirm, useToast } from "@/components/UIProvider";
import { apiErrorMessage } from "@/lib/api-client";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { SERVICE_REQUEST_STATUS_LABELS } from "@/lib/service-request-status";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

const PRIORITY_LABELS = (t: TFn): Record<string, string> => ({
  NORMAL: t("ui.normal"),
  IMPORTANT: t("ui.important"),
  URGENT: t("ui.urgent"),
  EMERGENCY: t("ui.emergency"),
});

// Shared with the machine's lifecycle panel, which used to print the raw
// status code for the same request.
const STATUS_LABELS = SERVICE_REQUEST_STATUS_LABELS;

interface Customer { id: string; name: string; companyId?: string | null; locations?: Location[]; }
interface Engineer { id: string; name: string; user?: { id?: string | null } | null; userId?: string | null; }
interface Machine {
  id: string;
  serialNumber: string;
  model?: string | null;
  currentOwnerId?: string | null;
  customerLocationId?: string | null;
  // A machine can belong to the company rather than to a customer. Without
  // these the picker showed nothing for a company-owned machine and a service
  // request could not be opened for it at all.
  companyId?: string | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
}
interface Location { id: string; name: string; }
interface ProblemDetail { id: string; description: string; }

interface ServiceRequest {
  id: string;
  requestNumber: string;
  customerId: string;
  locationId: string | null;
  machineId: string | null;
  description: string;
  priority: string;
  status: string;
  engineerId: string | null;
  customerRating: number | null;
  ratingNotes: string | null;
  resolutionNote?: string | null;
  createdAt: string;
  customer: Customer;
  location: Location | null;
  machine: Machine | null;
  engineer: Engineer | null;
  problems: ProblemDetail[];
  visits?: Array<{ id: string; visitedAt: string }>;
}

const priorityColors: Record<string, string> = {
  NORMAL: "bg-gray-100 text-gray-800",
  IMPORTANT: "bg-yellow-100 text-yellow-800",
  URGENT: "bg-orange-100 text-orange-800",
  EMERGENCY: "bg-red-100 text-red-800",
};

const statusColors: Record<string, string> = {
  NEW: "bg-blue-100 text-blue-800",
  ASSIGNED: "bg-purple-100 text-purple-800",
  VISITED: "bg-yellow-100 text-yellow-800",
  RESOLVED: "bg-green-100 text-green-800",
  NOT_RESOLVED: "bg-red-100 text-red-800",
  REASSIGNED: "bg-indigo-100 text-indigo-800",
  CLOSED: "bg-gray-100 text-gray-800",
};

const OPEN_STATUSES = ["NEW", "ASSIGNED", "VISITED", "NOT_RESOLVED", "REASSIGNED"];

export default function ServiceRequestsPage() {
  const { t, dir } = useI18n();
  const sessionUser = useSessionUser();
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const userRole = (session?.user as { role?: string } | undefined)?.role;
  const isEngineer = userRole === "ENGINEER";
  // T19: the accountant and HR manager are full-access roles too. A hard-coded
  // list of four roles hid "new request" from them, so the page looked empty.
  const canManageRequests = isFullAccessRole(userRole);
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  // A list request that started before a successful write may be stale by the
  // time the slower reference data arrives. It must not undo a confirmed row.
  const requestRevision = useRef(0);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const myEngineerId = engineers.find((engineer) => engineer.user?.id === session?.user?.id || engineer.userId === session?.user?.id)?.id ?? null;
  const [machines, setMachines] = useState<Machine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [assignEngineerId, setAssignEngineerId] = useState("");
  const [editingRequest, setEditingRequest] = useState<{ id: string; priority: string; description: string } | null>(null);
  const urlParams = useUrlParams(["focus", "scope"]);
  const focusedRequest = urlParams.focus ? requests.find((r) => r.id === urlParams.focus) : undefined;
  const [search, setSearchInput] = useSearchWithDefault(focusedRequest?.requestNumber ?? "");
  // Dashboard cards link here with ?scope=open|urgent|unassigned|month.
  const [scopeOverride, setScopeOverride] = useState<string | null>(null);
  const scope = scopeOverride ?? (["open", "urgent", "unassigned", "month"].includes(urlParams.scope ?? "") ? (urlParams.scope as string) : "");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [engineerFilter, setEngineerFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [form, setForm] = useState({
    customerId: "",
    locationId: "",
    machineId: "",
    description: "",
    priority: "NORMAL",
  });
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const fetchData = async () => {
    const revision = requestRevision.current;
    try {
      const [reqRes, custRes, engRes, machineRes] = await Promise.all([
        fetch("/api/service-requests", { cache: "no-store" }),
        fetch("/api/customers?fields=id,name"),
        fetch("/api/engineers"),
        fetch("/api/machines"),
      ]);
      if (!reqRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await reqRes.json().catch(() => null);
        if (revision === requestRevision.current) setLoadError(apiErrorMessage(failure, t));
        return;
      }
      // Guard the shape: a failed request resolves to an error object, and
      // storing that would make the `.filter()` below throw and blank the page.
      const [requestsData, customersData, engineersData, machinesData] = await Promise.all([
        reqRes.json(),
        custRes.json(),
        engRes.json(),
        machineRes.json(),
      ]);
      if (revision === requestRevision.current) {
        setRequests(Array.isArray(requestsData) ? requestsData : []);
        setLoadError("");
      }
      setCustomers(Array.isArray(customersData) ? customersData : []);
      setEngineers(Array.isArray(engineersData) ? engineersData : []);
      setMachines(Array.isArray(machinesData) ? machinesData : []);
    } catch {
      if (revision === requestRevision.current) setLoadError(t("common.loadFailed"));
      setCustomers([]);
      setEngineers([]);
      setMachines([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchData, ["service-requests", "engineers", "machines", "customers", "notifications"]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  const handleCreate = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // A refusal names the field it is about, the way the rest of the system does
    // («اختار «العميل»», «اكتب «الوصف»»). The bare «مطلوب» left the reader
    // hunting the form for the empty box, and it was the same word for both.
    const refusal =
      arabicFieldError({ required: true, type: "select-one", label: t("serviceRequests.selectCustomer"), value: form.customerId }) ??
      arabicFieldError({ required: true, type: "text", label: t("common.description"), value: form.description });
    if (refusal) {
      toastError(refusal);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          locationId: form.locationId || undefined,
          machineId: form.machineId || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      if (data && typeof data.id === "string") {
        const created = data as ServiceRequest;
        requestRevision.current += 1;
        setRequests((current) => [created, ...current.filter(({ id }) => id !== created.id)]);
      }
      setForm({ customerId: "", locationId: "", machineId: "", description: "", priority: "NORMAL" });
      setShowForm(false);
      refresh();
      notifyDataChanged(["service-requests", "machines", "customers", "notifications"]);
      toastSuccess(t("common.savedSuccessfully"));
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  const handleAssign = async (id: string) => {
    if (!assignEngineerId) {
      toastError(t("serviceRequests.assignPickEngineer"));
      return;
    }
    try {
      const res = await fetch(`/api/service-requests/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engineerId: assignEngineerId, status: "ASSIGNED" }),
      });
      if (!res.ok) {
        // Keep the picker open on the request that failed: closing it hid the
        // failure and left the operator thinking the request was assigned.
        const data = await res.json().catch(() => ({}));
        toastError(apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("serviceRequests.assigned"));
      setAssigningId(null);
      setAssignEngineerId("");
      refresh();
      notifyDataChanged(["service-requests", "engineers", "notifications"]);
    } catch {
      toastError(t("common.error"));
    }
  };

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  // A resolve the server refused has to say so inside the dialog: the request
  // stayed «جديد» and the button looked broken (D55). A request with no engineer
  // also gets the engineer picker here, because the server will not resolve one
  // before it is assigned.
  const [resolveError, setResolveError] = useState("");
  const [resolveEngineerId, setResolveEngineerId] = useState("");
  const [ratingId, setRatingId] = useState<string | null>(null);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingNote, setRatingNote] = useState("");

  const handleStatus = async (id: string, status: string, note?: string, engineerId?: string) => {
    if (status === "RESOLVED" && note === undefined) {
      setResolutionNote("");
      setResolveError("");
      setResolveEngineerId("");
      setResolvingId(id);
      return;
    }
    const res = await fetch(`/api/service-requests/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        status === "RESOLVED"
          ? { status, resolutionNote: note, ...(engineerId ? { engineerId } : {}) }
          : { status },
      ),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      const message = apiErrorMessage(data, t);
      if (status === "RESOLVED") setResolveError(message);
      toastError(message);
      return;
    }
    setResolvingId(null);
    setResolveError("");
    refresh();
    notifyDataChanged(["service-requests", "machines", "notifications"]);
  };

  // The customer's stars. The column and the satisfaction report existed with
  // nothing able to fill them; this is the one place a rating is written.
  const handleRate = async (id: string, rating: number | null) => {
    const res = await fetch(`/api/service-requests/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customerRating: rating, ratingNotes: ratingNote.trim() }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toastError(apiErrorMessage(data, t));
      return;
    }
    toastSuccess(t("serviceRequests.rateSaved"));
    setRatingId(null);
    setRatingValue(0);
    setRatingNote("");
    refresh();
    notifyDataChanged(["service-requests"]);
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmAction({ message: t("common.deleteConfirm") }))) return;
    const res = await fetch(`/api/service-requests/${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
    requestRevision.current += 1;
    setRequests((current) => current.filter((request) => request.id !== id));
    refresh();
    notifyDataChanged(["service-requests", "notifications"]);
    toastSuccess(t("common.deletedSuccessfully"));
  };

  const renderStars = (rating: number | null) => {
    if (rating === null) return null;
    return (
      <span className="text-yellow-500">
        {"★".repeat(rating)}{"☆".repeat(5 - rating)}
      </span>
    );
  };

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const filtered = requests.filter((request) => {
    if (isEngineer && myEngineerId && request.engineerId !== myEngineerId) {
      return false;
    }
    if (isEngineer && !myEngineerId) {
      return false;
    }

    const matchesScope =
      !scope ||
      (scope === "month"
        ? (request.visits ?? []).some((v) => new Date(v.visitedAt) >= monthStart)
        : OPEN_STATUSES.includes(request.status) &&
          (scope !== "urgent" || request.priority === "URGENT" || request.priority === "EMERGENCY") &&
          (scope !== "unassigned" || !request.engineerId));

    return (
      matchesScope &&
      (!statusFilter || request.status === statusFilter) &&
      (!priorityFilter || request.priority === priorityFilter) &&
      (!engineerFilter || request.engineerId === engineerFilter) &&
      inDateRange(request.createdAt, dateFrom, dateTo) &&
      (matchesQuery(request.requestNumber, search) ||
        matchesQuery(request.description, search) ||
        matchesQuery(request.customer?.name, search) ||
        matchesQuery(request.machine?.serialNumber, search) ||
        matchesQuery(request.engineer?.name, search))
    );
  });
  const hasActiveFilters = scope !== "" || statusFilter !== "" || priorityFilter !== "" || (!isEngineer && engineerFilter !== "") || dateFrom !== "" || dateTo !== "" || search !== "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openStatuses = ["NEW", "ASSIGNED", "VISITED", "REASSIGNED", "NOT_RESOLVED"];
  const urgentPriorities = ["URGENT", "EMERGENCY"];
  const stats = {
    total: filtered.length,
    open: filtered.filter((r) => openStatuses.includes(r.status)).length,
    urgent: filtered.filter((r) => urgentPriorities.includes(r.priority) && openStatuses.includes(r.status)).length,
    resolved: filtered.filter((r) => r.status === "RESOLVED").length,
  };

  const exportRequests = () => ({
    headers: [
      t("serviceRequests.requestNumber"),
      t("serviceRequests.customer"),
      t("serviceRequests.machine"),
      t("serviceRequests.priority"),
      t("serviceRequests.status"),
      t("serviceRequests.engineer"),
      t("common.date"),
      t("serviceRequests.problems"),
      t("serviceRequests.rating"),
    ],
    rows: filtered.map((req) => [
      req.requestNumber,
      req.customer.name,
      req.machine?.serialNumber || "",
      PRIORITY_LABELS(t)[req.priority] || req.priority,
      STATUS_LABELS[req.status] || req.status,
      req.engineer?.name || "",
      formatEgyptDateISO(req.createdAt),
      String(req.problems.length),
      req.customerRating != null ? String(req.customerRating) : "",
    ]),
  });

  const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.contracts.surface} ${SECTION_THEME.contracts.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="contracts" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("serviceRequests.title")}</h1>
          </div>
        </div>
        {canManageRequests && (
          <button onClick={() => { void refresh(); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700">
            <span className="text-lg leading-none">+</span>{t("serviceRequests.newRequest")}
          </button>
        )}
      </div>

      <StatsCards
        section="contracts"
        columns={4}
        stats={[
          { label: t("serviceRequests.stats.total"), value: formatNumberAr(stats.total), icon: <ClipboardList size={18} />, tone: "sky" },
          { label: t("serviceRequests.stats.open"), value: formatNumberAr(stats.open), icon: <ClipboardList size={18} />, tone: "blue" },
          { label: t("serviceRequests.stats.urgent"), value: formatNumberAr(stats.urgent), icon: <TriangleAlert size={18} />, tone: "red" },
          { label: t("serviceRequests.stats.resolved"), value: formatNumberAr(stats.resolved), icon: <CheckCircle2 size={18} />, tone: "green" },
        ]}
      />

      <FormModal open={showForm} onClose={() => setShowForm(false)} title={t("serviceRequests.newRequest")}>
        <form noValidate onSubmit={handleCreate} className="space-y-4">
          <SelectWithAdd
            label={t("serviceRequests.selectCustomer")}
            value={form.customerId}
            onChange={(v) => setForm({ ...form, customerId: v, locationId: "", machineId: "" })}
            options={customers.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t("serviceRequests.selectCustomer")}
            required
            quickAddTitle={t("ui.addANewCustomer")}
            quickAddFields={[
              { key: "name", label: t("ui.customerName"), required: true },
              { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx" },
              { key: "email", label: t("ui.email"), type: "email" },
              { key: "address", label: t("ui.address") },
              { key: "city", label: t("ui.city") },
              { key: "customerType", label: t("ui.customerType"), type: "select", options: [{ value: "INDIVIDUAL", label: t("ui.individual") }, { value: "COMPANY", label: t("ui.company") }] },
            ]}
            quickAddEndpoint="/api/customers"
            onQuickAddSuccess={(item) => {
              setCustomers((prev) => [...prev, item]);
              setForm((f) => ({ ...f, customerId: item.id, locationId: "", machineId: "" }));
            }}
          />
          <div className="space-y-1.5">
            <label htmlFor="sr-location" className="block text-sm font-medium text-slate-700">{t("machineDetails.location")}</label>
            <div id="sr-location" aria-label={t("machineDetails.location")}>
              <SearchableSelect value={form.locationId} onChange={(v) => setForm({ ...form, locationId: v, machineId: "" })} options={(customers.find(customer => customer.id === form.customerId)?.locations || []).map(location => ({ value: location.id, label: location.name }))} placeholder={t("common.selectOption")} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sr-machine" className="block text-sm font-medium text-slate-700">{t("serviceRequests.machine")}</label>
            <div id="sr-machine" aria-label={t("serviceRequests.machine")}>
              <SearchableSelect value={form.machineId} onChange={(v) => setForm({ ...form, machineId: v })} options={machines
                .filter((machine) => {
                  // The customer's own machines first, then the machines the
                  // selected company owns: a company machine still needs a
                  // service request, and it was missing from this list entirely.
                  const ownedByCustomer = machine.currentOwnerId === form.customerId;
                  const ownedByCompany = !machine.currentOwnerId && Boolean(machine.companyId) && machine.companyId === customers.find((c) => c.id === form.customerId)?.companyId;
                  const atLocation = !form.locationId || !machine.customerLocationId || machine.customerLocationId === form.locationId;
                  return (ownedByCustomer || ownedByCompany) && atLocation;
                })
                .map((machine) => ({
                  value: machine.id,
                  label: `${machine.serialNumber}${machine.model ? ` · ${machine.model}` : ""}${machine.currentOwnerId ? "" : ` · ${t("ui.companyMachine")}`}`,
                }))} placeholder={t("common.selectOption")} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="priority" className="block text-sm font-medium text-slate-700">{t("serviceRequests.priority")}</label>
            <select id="priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={inputClass}>
              <option value="NORMAL">{PRIORITY_LABELS(t).NORMAL}</option>
              <option value="IMPORTANT">{PRIORITY_LABELS(t).IMPORTANT}</option>
              <option value="URGENT">{PRIORITY_LABELS(t).URGENT}</option>
              <option value="EMERGENCY">{PRIORITY_LABELS(t).EMERGENCY}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="description" className="block text-sm font-medium text-slate-700">{t("common.description")}</label>
            <textarea id="description" placeholder={t("common.description")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} rows={3} required />
          </div>
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none"><SearchInput value={search} onChange={setSearchInput} placeholder={t("serviceRequests.searchPlaceholder")} /></div>
          <FilterSelect value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }} options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))} allLabel={`${t("serviceRequests.status")} — ${t("common.all")}`} className="md:w-40" />
          <FilterSelect value={priorityFilter} onChange={(v) => { setPriorityFilter(v); setPage(1); }} options={Object.entries(PRIORITY_LABELS(t)).map(([value, label]) => ({ value, label }))} allLabel={`${t("serviceRequests.priorityFilter")} — ${t("common.all")}`} className="md:w-36" />
          {!isEngineer && (
            <FilterSelect value={engineerFilter} onChange={(v) => { setEngineerFilter(v); setPage(1); }} options={engineers.map((e) => ({ value: e.id, label: e.name }))} allLabel={`${t("serviceRequests.engineerFilter")} — ${t("common.all")}`} className="md:w-44" />
          )}
          <DateRangeFilter from={dateFrom} to={dateTo} onFromChange={(v) => { setDateFrom(v); setPage(1); }} onToChange={(v) => { setDateTo(v); setPage(1); }} />
          {scope && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-800 border border-cyan-200">
              {scope === "month"
                ? t("ui.visitsThisMonth")
                : scope === "urgent"
                  ? t("ui.urgentAndEmergencyRequests")
                  : scope === "unassigned"
                    ? t("ui.unassignedRequests")
                    : t("ui.openRequests")}
              <button type="button" onClick={() => setScopeOverride("")} className="hover:text-cyan-950" aria-label={t("ui.clearTheScope")}>×</button>
            </span>
          )}
          {hasActiveFilters && (
            <button onClick={() => { setSearchInput(null); setScopeOverride(""); setStatusFilter(""); setPriorityFilter(""); setEngineerFilter(""); setDateFrom(""); setDateTo(""); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="md:ms-auto mt-2 md:mt-0 flex gap-2">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="serviceRequests" title={t("serviceRequests.title")} filename="service-requests" getRows={exportRequests} />
            <ExportButton filename="service-requests" getExport={exportRequests} disabled={filtered.length === 0} />
          </div>
        </div>
        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={7} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : requests.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.requestNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.customer")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.machine")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.priority")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.engineer")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.problems")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.rating")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
              {paged.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {paged.map((req) => (
                  <tr key={req.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm font-medium">{req.requestNumber}</td>
                    <td className="px-4 py-3 text-sm">
                      <Link href={`/customers?q=${encodeURIComponent(req.customer.name)}`} className="text-blue-600 hover:underline">
                        {req.customer.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {req.machine ? (
                        <Link href={`/machines?serial=${encodeURIComponent(req.machine.serialNumber)}`} className="font-mono text-blue-600 hover:underline">
                          {req.machine.serialNumber}
                        </Link>
                      ) : "-"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${priorityColors[req.priority] || ""}`}>
                        {PRIORITY_LABELS(t)[req.priority] || req.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${statusColors[req.status] || ""}`}>
                        {STATUS_LABELS[req.status] || req.status}
                      </span>
                      {req.resolutionNote && (
                        <p className="mt-1 max-w-[220px] text-xs text-slate-500" title={req.resolutionNote}>
                          {t("ui.resolutionP1", { p1: req.resolutionNote })}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm">{req.engineer?.name || "-"}</td>
                    <td className="px-4 py-3 text-sm"><DateTimeCell value={req.createdAt} /></td>
                    <td className="px-4 py-3 text-sm text-center">{req.problems.length}</td>
                    <td className="px-4 py-3 text-sm">{renderStars(req.customerRating)}</td>
                    <td className="px-4 py-3 text-sm">
                      <div className="flex gap-1 flex-wrap">
                        {canManageRequests && req.status !== "CLOSED" && req.status !== "RESOLVED" && req.status !== "NOT_RESOLVED" && (
                          <>
                            <button onClick={() => setAssigningId(assigningId === req.id ? null : req.id)} className="text-purple-600 hover:underline text-xs">
                              {t("serviceRequests.assign")}
                            </button>
                            <button onClick={() => handleStatus(req.id, "RESOLVED")} className="text-green-600 hover:underline text-xs">
                              {t("common.resolve")}
                            </button>
                            <button onClick={() => handleStatus(req.id, "NOT_RESOLVED")} className="text-red-600 hover:underline text-xs">
                              {t("common.notResolve")}
                            </button>
                          </>
                        )}

                        {isEngineer && req.engineerId === myEngineerId && req.status !== "CLOSED" && req.status !== "RESOLVED" && req.status !== "NOT_RESOLVED" && (
                          <>
                            <button onClick={() => handleStatus(req.id, "VISITED")} className="text-amber-600 hover:underline text-xs">
                              {t("serviceRequests.visited")}
                            </button>
                            <button onClick={() => handleStatus(req.id, "RESOLVED")} className="text-green-600 hover:underline text-xs">
                              {t("common.resolve")}
                            </button>
                            <button onClick={() => handleStatus(req.id, "NOT_RESOLVED")} className="text-red-600 hover:underline text-xs">
                              {t("common.notResolve")}
                            </button>
                          </>
                        )}

                        {(canManageRequests || (isEngineer && req.engineerId === myEngineerId)) && req.status === "RESOLVED" && (
                          <button onClick={() => handleStatus(req.id, "CLOSED")} className="text-gray-600 hover:underline text-xs">{t("serviceRequests.closed")}</button>
                        )}
                        {canManageRequests && (req.status === "RESOLVED" || req.status === "CLOSED") && (
                          <button onClick={() => handleStatus(req.id, req.engineerId ? "ASSIGNED" : "NEW")} className="text-sky-600 hover:underline text-xs">{t("ui.reopen")}</button>
                        )}
                        {canManageRequests && (req.status === "RESOLVED" || req.status === "CLOSED") && (
                          <button
                            type="button"
                            onClick={() => {
                              setRatingId(ratingId === req.id ? null : req.id);
                              setRatingValue(req.customerRating ?? 0);
                              setRatingNote(req.ratingNotes ?? "");
                            }}
                            className="text-amber-600 hover:underline text-xs"
                          >
                            {t("serviceRequests.rateAction")}
                          </button>
                        )}
                        {canManageRequests && (
                          <>
                            <RowAction label={t("common.edit")} icon={<Pencil size={12} />} onClick={() => setEditingRequest({ id: req.id, priority: req.priority, description: req.description })} />
                            <RowAction label={t("common.delete")} icon={<Trash2 size={12} />} onClick={() => handleDelete(req.id)} tone="danger" />
                          </>
                        )}
                      </div>
                      {assigningId === req.id && canManageRequests && (
                        <div className="mt-2 flex gap-1">
                          <SearchableSelect value={assignEngineerId} onChange={setAssignEngineerId} options={engineers.map((eng) => ({ value: eng.id, label: eng.name }))} placeholder={t("serviceRequests.selectEngineer")} className="min-w-44 flex-1" />
                          <button type="button" onClick={() => handleAssign(req.id)} className="bg-blue-600 text-white px-2 py-1 rounded text-xs hover:bg-blue-700">{t("serviceRequests.ok")}</button>
                          <button
                            type="button"
                            onClick={() => { setAssigningId(null); setAssignEngineerId(""); }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            {t("common.cancel")}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} />
          </>
        )}
      </div>
      <FormModal open={Boolean(ratingId)} onClose={() => { setRatingId(null); setRatingValue(0); setRatingNote(""); }} title={t("serviceRequests.rateTitle")}>
        <div className="space-y-4">
          <p className="text-sm text-slate-600">{t("serviceRequests.rateHint")}</p>
          <div className="flex items-center justify-center gap-2" dir="ltr">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRatingValue(star)}
                aria-label={`${star}`}
                aria-pressed={star <= ratingValue}
                className={`text-4xl leading-none transition ${star <= ratingValue ? "text-yellow-500" : "text-gray-300 hover:text-yellow-300"}`}
              >
                ★
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="rating-note" className="block text-sm font-medium text-slate-700">{t("serviceRequests.rateNoteLabel")}</label>
            <textarea
              id="rating-note"
              value={ratingNote}
              onChange={(e) => setRatingNote(e.target.value)}
              rows={3}
              placeholder={t("serviceRequests.rateNotePlaceholder")}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setRatingId(null); setRatingValue(0); setRatingNote(""); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">{t("common.cancel")}</button>
            <button
              type="button"
              disabled={ratingValue < 1}
              onClick={() => ratingId && handleRate(ratingId, ratingValue)}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("serviceRequests.rateSave")}
            </button>
            <button
              type="button"
              onClick={() => ratingId && handleRate(ratingId, null)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm"
            >
              {t("serviceRequests.rateClear")}
            </button>
          </div>
        </div>
      </FormModal>
      <FormModal open={Boolean(editingRequest)} onClose={() => setEditingRequest(null)} title={t("common.edit")}>
        {editingRequest && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-sr-priority" className="block text-sm font-medium text-slate-700">{t("serviceRequests.priority")}</label>
              <select
                id="edit-sr-priority"
                value={editingRequest.priority}
                onChange={(e) => setEditingRequest({ ...editingRequest, priority: e.target.value })}
                className={inputClass}
              >
                <option value="NORMAL">{PRIORITY_LABELS(t).NORMAL}</option>
                <option value="IMPORTANT">{PRIORITY_LABELS(t).IMPORTANT}</option>
                <option value="URGENT">{PRIORITY_LABELS(t).URGENT}</option>
                <option value="EMERGENCY">{PRIORITY_LABELS(t).EMERGENCY}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-sr-description" className="block text-sm font-medium text-slate-700">{t("common.description")}</label>
              <textarea
                id="edit-sr-description"
                value={editingRequest.description}
                onChange={(e) => setEditingRequest({ ...editingRequest, description: e.target.value })}
                rows={4}
                className={inputClass}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingRequest(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">{t("common.cancel")}</button>
              <button
                type="button"
                disabled={!editingRequest.description.trim()}
                onClick={async () => {
                  if (!editingRequest) return;
                  const res = await fetch(`/api/service-requests/${editingRequest.id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      priority: editingRequest.priority,
                      description: editingRequest.description.trim(),
                    }),
                  });
                  if (res.ok) {
                    toastSuccess(t("common.updatedSuccessfully"));
                    setEditingRequest(null);
                    await fetchData();
                    notifyDataChanged(["service-requests"]);
                  } else {
                    const payload = await res.json().catch(() => null);
                    toastError(apiErrorMessage(payload, t));
                  }
                }}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {t("common.save")}
              </button>
            </div>
          </div>
        )}
      </FormModal>
      <FormModal
        open={Boolean(resolvingId)}
        onClose={() => { setResolvingId(null); setResolveError(""); }}
        title={t("ui.confirmResolvingTheRequest")}
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t("ui.theRequestWillMoveTo")}</p>
          {(() => {
            const target = requests.find((request) => request.id === resolvingId);
            if (!target || target.engineerId) return null;
            return (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">الطلب ده مش مسند لمهندس، ومش هينفع يتحول لـ«تم الحل» قبل الإسناد.</p>
                <div className="mt-2">
                  <SearchableSelect
                    value={resolveEngineerId}
                    onChange={setResolveEngineerId}
                    options={engineers.map((eng) => ({ value: eng.id, label: eng.name }))}
                    placeholder={t("serviceRequests.selectEngineer")}
                    className="w-full"
                  />
                </div>
              </div>
            );
          })()}
          <textarea
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            rows={4}
            placeholder={t("ui.exampleTheFuserUnitWas")}
            className={inputClass}
          />
          {resolveError && (
            <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-900">
              <p className="font-semibold">الطلب ما اتحولش لـ«تم الحل»</p>
              <p className="mt-1 whitespace-pre-line">{resolveError}</p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setResolvingId(null); setResolveError(""); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">{t("common.cancel")}</button>
            <button
              type="button"
              disabled={!resolutionNote.trim()}
              onClick={() => resolvingId && handleStatus(resolvingId, "RESOLVED", resolutionNote.trim(), resolveEngineerId || undefined)}
              className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("ui.resolved_2")}
            </button>
          </div>
        </div>
      </FormModal>
    </div>
  );
}
