"use client";

import { apiErrorMessage } from "@/lib/api-client";
import { formatEgyptDateISO } from "@/lib/datetime";
import { serviceRequestStatusLabel } from "@/lib/service-request-status";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import { Plus, Trash2, Upload, Save, Printer, Boxes, Hammer, BadgeCheck, RefreshCcw, Pencil } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { buildExportPayload } from "@/lib/entity-columns";
import FormModal from "@/components/FormModal";
import ContractTypeChooser from "@/components/ContractTypeChooser";
import StatsCards from "@/components/StatsCards";
import SelectWithAdd from "@/components/SelectWithAdd";
import ImportDialog from "@/components/ImportDialog";
import PrinterLoader from "@/components/PrinterLoader";
import { DateTimeCell } from "@/components/DateTimeCell";
import { useConfirm, useToast } from "@/components/UIProvider";
import ReplaceMachineModal, {
  DeleteBlockedModal,
  type MachineBlockers,
} from "@/components/ReplaceMachineModal";
import { useUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { formatNumberAr } from "@/lib/format-number";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { usePermissions } from "@/components/PermissionsProvider";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import DateField from "@/components/DateField";

interface Machine {
  id: string;
  serialNumber: string;
  manufacturer: string;
  model: string;
  isColor: boolean;
  paperSize: string;
  currentStatus: string;
  purchaseDate: string;
  purchasePrice: number;
  notes: string;
  currentOwnerId: string;
  currentOwner: { name: string } | null;
  deliveryBlack?: number | null;
  deliveryColor?: number | null;
  isPrinter?: boolean;
  productId?: string | null;
  companyId?: string | null;
  company?: { id: string; name: string; nameAr: string | null } | null;
  createdAt: string;
}

type MachineExportRow = Pick<Machine, "serialNumber" | "manufacturer" | "model" | "deliveryBlack" | "deliveryColor" | "isPrinter" | "isColor" | "currentStatus" | "purchasePrice" | "purchaseDate" | "currentOwner">;

interface MachineStats {
  total: number;
  rented: number;
  scrapped: number;
  sold: number;
  inWarehouse: number;
  underMaintenance: number;
}

const EMPTY_MACHINE_STATS: MachineStats = { total: 0, sold: 0, rented: 0, inWarehouse: 0, underMaintenance: 0, scrapped: 0 };

interface MachineDetails extends Machine {
  currentOwner: { id: string; name: string; phone?: string | null } | null;
  customerLocation: { name: string; address?: string | null; customer: { id: string; name: string } } | null;
  warranty: { startDate: string; endDate: string; isExpired: boolean } | null;
  meterReadings: { id: string; reading: number; colorReading?: number | null; readingDate: string; source: string; notes?: string | null; enteredById?: string | null; isRestart?: boolean; unitPrice?: number | null; amount?: number | null; difference?: number | null }[];
  history: { id: string; transactionType: string; date: string; financialValue?: number | null; notes?: string | null; customer?: { name: string } | null }[];
  contracts: { id: string; contract: { id: string; contractNumber: string; status: string; endDate: string; contractType: string } }[];
  serviceRequests: { id: string; requestNumber: string; status: string; priority: string; createdAt: string; engineer?: { name: string } | null; visits: { id: string; visitedAt: string; resolved: boolean; engineer: { name: string } }[] }[];
}

const STATUS_COLORS: Record<string, string> = {
  SOLD: "bg-green-100 text-green-800",
  RENTED: "bg-blue-100 text-blue-800",
  IN_WAREHOUSE: "bg-gray-100 text-gray-800",
  UNDER_MAINTENANCE: "bg-yellow-100 text-yellow-800",
  UNDER_INSPECTION: "bg-orange-100 text-orange-800",
  SCRAPPED: "bg-red-100 text-red-800",
};

const STATUS_LABELS = (t: TFn): Record<string, string> => ({
  SOLD: t("ui.sold"),
  RENTED: t("ui.rented"),
  IN_WAREHOUSE: t("ui.inTheWarehouse"),
  UNDER_MAINTENANCE: t("ui.underMaintenance"),
  UNDER_INSPECTION: t("ui.underInspection"),
  SCRAPPED: t("ui.scrapped"),
});

const emptyForm = {
  serialNumber: "",
  manufacturer: "",
  model: "",
  isColor: false,
  isPrinter: false,
  deliveryBlack: "",
  deliveryColor: "",
  paperSize: "A4",
  purchaseDate: "",
  purchasePrice: "",
  notes: "",
  currentOwnerId: "",
  productId: "",
  companyId: "",
};

export default function MachinesPage() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  
  const [machines, setMachines] = useState<Machine[]>([]);
  // companyIds comes with the customer list and is what fills the machine's
  // company when an owner is picked.
  const [customers, setCustomers] = useState<{ id: string; name: string; companyIds?: string[] }[]>([]);
  const [companyOptions, setCompanyOptions] = useState<{ id: string; name: string; nameAr: string | null }[]>([]);
  const urlParams = useUrlParams(["serial", "status"]);
  const [search, setSearchInput] = useSearchWithDefault(urlParams.serial ?? "");
  const [showForm, setShowForm] = useState(false);
  const [editingMachine, setEditingMachine] = useState<Machine | null>(null);
  const [form, setForm] = useState(emptyForm);
  // Products a machine can be attached to. A machine reaches a company through
  // its product, so the form offers the link at creation time.
  const [productOptions, setProductOptions] = useState<{ id: string; name: string; company?: { name: string } | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  // A refusal belongs under the field that caused it, in Arabic. The toast only
  // ever carries our own sentence, never a raw server string.
  const [serialError, setSerialError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MachineDetails | null>(null);
  // «اعمل عقد» on a machine: choose the type, then the contract form opens with
  // this machine, its owner and its price already in it.
  const [contractFor, setContractFor] = useState<MachineDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  // A refused delete, and the machine the replacement flow should open for.
  const [blockedMachine, setBlockedMachine] = useState<{
    blockers: MachineBlockers;
    serialNumber: string;
  } | null>(null);
  const [replaceMachineId, setReplaceMachineId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // The dashboard links here with ?status=service (maintenance + inspection) or a single status.
  const [statusOverride, setStatusOverride] = useState<string | null>(null);
  const statusFilter = statusOverride ?? urlParams.status ?? "";
  const setStatusFilter = (value: string) => setStatusOverride(value);
  const [showImport, setShowImport] = useState(false);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<MachineStats>(EMPTY_MACHINE_STATS);
  const PAGE_SIZE = 25;

  // The list is filtered and paged on the server; the page only holds one page.
  const buildMachinesUrl = (pageNumber: number, pageSize: number, forExport = false) => {
    const params = new URLSearchParams();
    params.set("page", String(pageNumber));
    params.set("pageSize", String(pageSize));
    if (forExport) params.set("export", "1");
    if (search) params.set("q", search);
    if (statusFilter) params.set("status", statusFilter);
    return `/api/machines?${params.toString()}`;
  };

  const fetchMachines = async () => {
    try {
      const [mRes, cRes] = await Promise.all([
        fetch(buildMachinesUrl(page, PAGE_SIZE)),
        fetch("/api/customers?fields=id,name"),
      ]);
      if (!mRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await mRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }
      // Guard the shape: a failed request resolves to an error object, and
      // storing that would make the `.filter()` below throw and blank the page.
      const [machinesData, customersData] = await Promise.all([mRes.json(), cRes.json()]);
      if (Array.isArray(machinesData)) {
        setMachines(machinesData);
      } else {
        const list = machinesData as { items?: Machine[]; total?: number; stats?: MachineStats } | null;
        setMachines(Array.isArray(list?.items) ? list.items : []);
        setTotal(Number(list?.total) || 0);
        setStats(list?.stats ?? EMPTY_MACHINE_STATS);
      }
      setCustomers(Array.isArray(customersData) ? customersData : []);
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
      setMachines([]);
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchMachines, ["machines", "sales", "contracts", "workshop", "customers"]);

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
  }, [search, statusFilter, page, refresh]);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  const hasActiveFilters = statusFilter !== "" || search !== "";
  const filtered = machines;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = machines;

  const exportMachines = async () => {
    const rows: MachineExportRow[] = [];
    const exportPageSize = 1_000;
    for (let index = 0; index < 100; index += 1) {
      const res = await fetch(buildMachinesUrl(index + 1, exportPageSize, true), { cache: "no-store" });
      if (!res.ok) throw new Error(`Machine export request failed (${res.status})`);
      const body = (await res.json()) as { items?: MachineExportRow[]; total?: number } | null;
      if (!body || !Array.isArray(body.items) || typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0) {
        throw new Error("Invalid machine export response");
      }
      rows.push(...body.items);
      if (rows.length >= body.total) return exportRows(rows);
      if (body.items.length === 0) throw new Error("Incomplete machine export response");
    }
    throw new Error("Machine export exceeded its page limit");
  };

  // Same registry the importer reads. The delivery counters are two columns now
  // instead of one "black/color" string, so the file comes back readable.
  const exportRows = (rows: MachineExportRow[]) =>
    buildExportPayload(
      "machines",
      rows.map((m) => ({ ...m, __purchaseDate: m.purchaseDate ? formatEgyptDateISO(m.purchaseDate) : "" })) as unknown as Record<string, unknown>[],
      locale === "en" ? "en" : "ar",
      { machine: t("products.machine"), sparePart: t("products.sparePart") },
      "machines",
    );

  // Readable by roles that may not write to it: add, edit, replace and delete
  // all follow the matrix instead of showing for everyone.
  const { canAct } = usePermissions();
  const canAdd = canAct("machines", "add");
  const canEdit = canAct("machines", "edit");
  const canDelete = canAct("machines", "delete");

  const openEdit = (machine: Machine) => {
    setEditingMachine(machine);
    setForm({
      serialNumber: machine.serialNumber || "",
      manufacturer: machine.manufacturer || "",
      model: machine.model || "",
      isColor: Boolean(machine.isColor),
      paperSize: machine.paperSize || "A4",
      purchaseDate: machine.purchaseDate ? formatEgyptDateISO(machine.purchaseDate) : "",
      purchasePrice: machine.purchasePrice != null ? String(machine.purchasePrice) : "",
      notes: machine.notes || "",
      currentOwnerId: machine.currentOwnerId || "",
      deliveryBlack: machine.deliveryBlack != null ? String(machine.deliveryBlack) : "",
      deliveryColor: machine.deliveryColor != null ? String(machine.deliveryColor) : "",
      isPrinter: Boolean(machine.isPrinter),
      productId: machine.productId || "",
      companyId: machine.companyId || "",
    });
    setShowForm(true);
  };

  useEffect(() => {
    if (!showForm) return;
    let cancelled = false;
    fetch("/api/machines/product-options", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setProductOptions(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    fetch("/api/companies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setCompanyOptions(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showForm]);

  const closeForm = () => {
    setSerialError(null);
    setShowForm(false);
    setEditingMachine(null);
    setForm(emptyForm);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        purchasePrice: form.purchasePrice ? parseFloat(form.purchasePrice) : null,
        purchaseDate: form.purchaseDate || null,
        deliveryBlack: form.deliveryBlack !== "" ? parseInt(String(form.deliveryBlack), 10) : null,
        deliveryColor: form.deliveryColor !== "" ? parseInt(String(form.deliveryColor), 10) : null,
        currentOwnerId: form.currentOwnerId || null,
        productId: form.productId || null,
        companyId: form.companyId || null,
      };
      const res = await fetch(
        editingMachine ? `/api/machines/${editingMachine.id}` : "/api/machines",
        {
          method: editingMachine ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json?.code === "string" ? json.code : "";
        const serverMessage = typeof json?.error === "string" ? json.error : "";
        if (code === "SERIAL_DUPLICATE" || code === "SERIAL_REQUIRED") {
          setSerialError(serverMessage || t("ui.theMachineNumberSerialIs"));
        }
        // Our own sentence for the serial, and the server's own Arabic sentence
        // for every other refusal: "حدث خطأ" alone told the accountant nothing
        // about which field the server had refused.
        const arabicServerMessage = /[\u0600-\u06FF]/.test(serverMessage) ? serverMessage : "";
        toastError(
          code === "SERIAL_DUPLICATE" || code === "SERIAL_REQUIRED"
            ? t("ui.checkTheMachineNumberSerial")
            : arabicServerMessage || t("common.error"),
        );
        return;
      }
      toastSuccess(editingMachine ? t("common.updatedSuccessfully") : t("common.addedSuccessfully"));
      closeForm();
      refresh();
      notifyDataChanged(["machines", "sales", "workshop", "contracts", "customers"]);
    } catch {
      toastError(t("common.connectionError"));
    } finally {
      setSaving(false);
    }
  };

  /**
   * A machine under a contract cannot be deleted — the contract link cascades
   * and the customer would silently lose coverage. The API answers 409 with the
   * full list of blockers, so a refused delete has to be surfaced as a refusal
   * plus the replacement flow, never as a success toast.
   */
  const handleDelete = async (id: string, serialNumber: string) => {
    const target = machines.find((m) => m.id === id);
    const label = [target?.manufacturer, target?.model].filter(Boolean).join(" ");
    if (!(await confirmAction({
      title: `${t("common.delete")}: ${serialNumber}`,
      message: t("ui.p1MachineP2P3Its", { p1: t("common.deleteConfirm"), p2: serialNumber, p3: label ? ` (${label})` : "" }),
    }))) return;
    const res = await fetch(`/api/machines/${id}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (json.code === "MACHINE_HAS_HISTORY" && json.blockers) {
        setBlockedMachine({ blockers: json.blockers, serialNumber });
        return;
      }
      toastError(json.error ?? t("common.error"));
      return;
    }

    refresh();
    notifyDataChanged(["machines", "sales", "workshop", "contracts", "customers"]);
    toastSuccess(t("common.deletedSuccessfully"));
  };

  const setField = (field: string, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  // Recording a counter is a machine action, not a side effect of a test: the
  // form posts to the machine's own counter log and the panel shows the answer.
  const [counter, setCounter] = useState({ black: "", color: "", unitPrice: "", date: "", notes: "", restart: false });
  // What the reading just saved comes to, shown back to the accountant so the
  // figure is on screen next to the reading it belongs to.
  const [counterResult, setCounterResult] = useState<{ difference: number | null; unitPrice: number | null; amount: number | null } | null>(null);
  const [counterState, setCounterState] = useState({ saving: false, error: "", ok: "" });

  const submitCounter = async (machineId: string) => {
    setCounterState({ saving: true, error: "", ok: "" });
    try {
      const res = await fetch(`/api/machines/${machineId}/readings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reading: counter.black === "" ? null : counter.black,
          colorReading: counter.color === "" ? null : counter.color,
          unitPrice: counter.unitPrice === "" ? null : counter.unitPrice,
          readingDate: counter.date || undefined,
          notes: counter.notes,
          isRestart: counter.restart,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setCounterState({ saving: false, error: data?.error || t("common.error"), ok: "" });
        return;
      }
      setCounterState({ saving: false, error: "", ok: data?.message || t("machineDetails.counterSaved") });
      setCounterResult({
        difference: data?.difference ?? null,
        unitPrice: data?.reading?.unitPrice ?? null,
        amount: data?.amount ?? null,
      });
      setCounter({ black: "", color: "", unitPrice: "", date: "", notes: "", restart: false });
      await openDetails(machineId);
    } catch {
      setCounterState({ saving: false, error: t("common.error"), ok: "" });
    }
  };

  const openDetails = async (id: string) => {
    setDetailsLoading(true);
    try {
      const res = await fetch(`/api/machines/${id}`, { cache: "no-store" });
      if (res.ok) {
        setSelected(await res.json());
        return;
      }
      // A refusal or a server error used to close the loading panel and leave
      // nothing on screen, which reads as a button that does not work.
      const data = await res.json().catch(() => null);
      toastError(data?.error || t("ui.couldNotOpenTheLifecycle", { p1: res.status }));
    } catch {
      toastError(t("ui.couldNotOpenTheLifecycle_2"));
    } finally {
      setDetailsLoading(false);
    }
  };

  const date = (value: string) => value ? `${new Date(value).toLocaleDateString("en-GB")} ${new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "—";
  const isOpen = (status: string) => !["RESOLVED", "CLOSED"].includes(status);

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.stock.surface} ${SECTION_THEME.stock.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="stock" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("machines.title")}</h1>
          </div>
        </div>
        {canAdd && (
        <button onClick={() => { void refresh(); setEditingMachine(null); setForm(emptyForm); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700">
          <Plus size={16} />{t("machines.addMachine")}
        </button>
        )}
      </div>

      <StatsCards
        section="stock"
        columns={4}
        stats={[
          { label: t("machines.stats.total"), value: loadError ? "—" : formatNumberAr(stats.total), icon: <Printer size={18} />, tone: "sky" },
          { label: t("machines.stats.sold"), value: loadError ? "—" : formatNumberAr(stats.sold), icon: <BadgeCheck size={18} />, tone: "green" },
          { label: t("machines.stats.rented"), value: loadError ? "—" : formatNumberAr(stats.rented), icon: <BadgeCheck size={18} />, tone: "sky" },
          { label: t("machines.stats.inWarehouse"), value: loadError ? "—" : formatNumberAr(stats.inWarehouse), icon: <Boxes size={18} />, tone: "slate" },
          { label: t("machines.stats.underMaintenance"), value: loadError ? "—" : formatNumberAr(stats.underMaintenance), icon: <Hammer size={18} />, tone: "amber" },
          { label: t("machines.stats.scrapped"), value: loadError ? "—" : formatNumberAr(stats.scrapped), icon: <Hammer size={18} />, tone: "rose" },
        ]}
      />

      <FormModal open={showForm} onClose={closeForm} title={editingMachine ? `${t("common.edit")} — ${editingMachine.serialNumber}` : t("machines.addMachine")} wide>
        <form noValidate onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700">
              {t("machines.serialNumber")} <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              value={form.serialNumber}
              onChange={(e) => {
                // Clear the custom message as soon as the user types, otherwise
                // the browser keeps the field invalid.
                e.currentTarget.setCustomValidity("");
                if (serialError) setSerialError(null);
                setField("serialNumber", e.target.value);
              }}
              aria-invalid={serialError ? true : undefined}
              aria-describedby={serialError ? "machine-serial-error" : undefined}
              onInvalid={(e) => {
                // The browser speaks English by default; this form is Arabic.
                const input = e.currentTarget;
                input.setCustomValidity(
                  input.validity.valueMissing ? t("ui.theMachineNumberSerialIs_2") : t("ui.checkTheMachineNumberSerial_2"),
                );
              }}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
            {serialError && (
              <p id="machine-serial-error" role="alert" className="text-xs font-medium text-rose-600">
                {serialError}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="manufacturer" className="block text-sm font-medium text-slate-700">{t("machines.manufacturer")}</label>
            <input id="manufacturer" type="text" value={form.manufacturer} onChange={(e) => setField("manufacturer", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="model" className="block text-sm font-medium text-slate-700">{t("machines.model")}</label>
            <input id="model" type="text" value={form.model} onChange={(e) => setField("model", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="product" className="block text-sm font-medium text-slate-700">{t("ui.product")}</label>
            <select id="product" value={form.productId} onChange={(e) => setField("productId", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("ui.noProduct")}</option>
              {productOptions.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.company?.name ? `${product.name} — ${product.company.name}` : product.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700">{t("ui.colour")}</label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2.5">
              <input type="checkbox" checked={form.isColor} onChange={(e) => setField("isColor", e.target.checked)} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
              <span className="text-sm">{t("ui.yes")}</span>
            </label>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="paperSize" className="block text-sm font-medium text-slate-700">{t("ui.paperSize")}</label>
            <select id="paperSize" value={form.paperSize} onChange={(e) => setField("paperSize", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A3_A4">A3/A4</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="purchaseDate" className="block text-sm font-medium text-slate-700">{t("ui.purchaseDate")}</label>
            <DateField id="purchaseDate" value={form.purchaseDate} onChange={(iso) => setField("purchaseDate", iso)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="purchasePrice" className="block text-sm font-medium text-slate-700">{t("ui.purchasePrice")}</label>
            <input id="purchasePrice" type="number" value={form.purchasePrice} onChange={(e) => setField("purchasePrice", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <SelectWithAdd
            label={t("ui.currentOwner")}
            value={form.currentOwnerId}
            onChange={(v) => {
              setField("currentOwnerId", v);
              // The machine belongs where its owner trades: pick his company
              // unless the user already chose one.
              const owner = customers.find((c) => c.id === v);
              const ownerCompany = owner?.companyIds?.[0];
              if (ownerCompany && !form.companyId) setField("companyId", ownerCompany);
            }}
            options={customers.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t("ui.noOwner")}
            quickAddTitle={t("ui.addANewCustomer")}
            quickAddFields={[
              { key: "name", label: t("ui.customerName"), required: true, colSpan: 2 },
              { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx", colSpan: 1 },
              { key: "email", label: t("ui.email"), type: "email", colSpan: 1 },
              { key: "address", label: t("ui.address"), colSpan: 2 },
              {
                key: "customerType",
                label: t("ui.customerType"),
                type: "select",
                options: [
                  { value: "INDIVIDUAL", label: t("ui.individual") },
                  { value: "COMPANY", label: t("ui.company") },
                ],
                colSpan: 1,
              },
            ]}
            quickAddEndpoint="/api/customers"
            notifyEntities={["customers"]}
            onQuickAddSuccess={(item) => {
              setCustomers((prev) => (prev.some((c) => c.id === item.id) ? prev : [...prev, item]));
              setField("currentOwnerId", item.id);
              toastSuccess(t("ui.theCustomerWasAdded"));
            }}
          />
          <div className="space-y-1.5">
            <label htmlFor="company_3" className="block text-sm font-medium text-slate-700">{t("ui.company_3")}</label>
            <select id="company_3" value={form.companyId} onChange={(e) => setField("companyId", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("ui.noCompany")}</option>
              {companyOptions.map((c) => (
                <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">{t("ui.theCompanyTheMachineBelongs")}</p>
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700">{t("machines.deliveryCounters")}</label>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" min="0" step="1" value={form.deliveryBlack} onChange={(e) => setField("deliveryBlack", e.target.value)} placeholder={t("copierTests.blackCounter")} dir="ltr" className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <input type="number" min="0" step="1" value={form.deliveryColor} onChange={(e) => setField("deliveryColor", e.target.value)} placeholder={t("copierTests.colorCounter")} dir="ltr" className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700">{t("machines.printer")}</label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2.5">
              <input type="checkbox" checked={form.isPrinter} onChange={(e) => setField("isPrinter", e.target.checked)} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
              <span className="text-sm">{t("common.yes")}</span>
            </label>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="notes" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
            <input id="notes" type="text" value={form.notes} onChange={(e) => setField("notes", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end md:col-span-2 lg:col-span-3">
            <button type="button" onClick={closeForm} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput
              value={search}
              onChange={setSearchInput}
              placeholder={t("machines.searchPlaceholder")}
            />
          </div>
          <FilterSelect
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v); setPage(1); }}
            options={Object.entries(STATUS_LABELS(t)).map(([value, label]) => ({ value, label }))}
            allLabel={`${t("machines.status")} — ${t("common.all")}`}
            className="md:w-44"
          />
          {hasActiveFilters && (
            <button
              onClick={() => { setSearchInput(null); setStatusFilter(""); }}
              className="text-sm text-gray-500 hover:text-gray-700 underline"
            >
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex gap-2 md:ms-auto mt-2 md:mt-0">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="machines" title={t("machines.title")} filename="machines" getRows={exportMachines} />
            <ExportButton filename="machines" getExport={exportMachines} disabled={total === 0} />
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
            <><ListSkeleton columns={7} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : machines.length === 0 ? (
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
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("machines.serialNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("machines.manufacturer")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("machines.model")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("machines.deliveryCounters")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("machines.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.paperSize")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.currentOwner")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
              {paged.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {paged.map((machine) => (
                  <tr key={machine.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm">
                      {machine.serialNumber}
                      {machine.isPrinter ? (<span className="ms-2 inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">{t("machines.printer")}</span>) : null}
                      {/* The machine's own company, not the product it came from: a machine
                        can have a company and no product, and the column used to read the
                        product and claim the machine was unlinked. */}
                    {machine.company ? (
                      <span className="ms-2 inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {machine.company.nameAr || machine.company.name}
                      </span>
                    ) : (
                      <span className="ms-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        {t("ui.noCompany")}
                      </span>
                    )}
                    </td>
                    <td className="px-4 py-3 text-sm">{machine.manufacturer}</td>
                    <td className="px-4 py-3 text-sm">{machine.model}</td>
                    <td className="px-4 py-3 text-sm whitespace-nowrap"><span dir="ltr">{machine.deliveryBlack != null || machine.deliveryColor != null ? `${machine.deliveryBlack ?? "—"} / ${machine.deliveryColor ?? "—"}` : "—"}</span></td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2 py-1 rounded-full text-xs font-medium ${
                          STATUS_COLORS[machine.currentStatus] || "bg-gray-100 text-gray-800"
                        }`}
                      >
                        {STATUS_LABELS(t)[machine.currentStatus] || machine.currentStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm">{machine.paperSize}</td>
                    <td className="px-4 py-3 text-sm">
                      {machine.currentOwner?.name ? (
                        <Link href={`/customers?q=${encodeURIComponent(machine.currentOwner.name)}`} className="font-medium text-blue-600 hover:underline">
                          {machine.currentOwner.name}
                        </Link>
                      ) : "—"}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <DateTimeCell value={machine.createdAt} />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => openDetails(machine.id)}
                        className="text-blue-600 hover:text-blue-800 text-sm me-3"
                      >
                        {t("machineDetails.view")}
                      </button>
                      {canEdit && <button
                        onClick={() => openEdit(machine)}
                        className="text-sky-600 hover:text-sky-800 text-sm me-3"
                      >
                        <Pencil size={14} className="inline-block me-1" />
                        {t("common.edit")}
                      </button>}
                      {canEdit && <button
                        onClick={() => setReplaceMachineId(machine.id)}
                        title={t("replacement.subtitle")}
                        className="text-amber-600 hover:text-amber-800 text-sm me-3"
                      >
                        <RefreshCcw size={14} className="inline-block me-1" />
                        {t("replacement.action")}
                      </button>}
                      {canDelete && <button
                        onClick={() => handleDelete(machine.id, machine.serialNumber)}
                        className="text-red-600 hover:text-red-800 text-sm"
                      >
                        <Trash2 size={14} className="inline-block me-1" />{t("common.delete")}
                      </button>}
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

      {(selected || detailsLoading) && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" role="dialog" aria-modal="true">
          <div className="my-auto w-full max-w-5xl rounded-2xl bg-slate-50 shadow-2xl" dir={dir}>
            <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-5 py-4 sm:px-7">
              <div>
                <p className="text-sm text-slate-500">{t("machines.title")}</p>
                <h2 className="text-xl font-bold text-slate-900">{selected?.serialNumber || t("common.loading")}</h2>
              </div>
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setContractFor(selected)}
                    className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-100"
                  >
                    {t("contracts.createContractButton")}
                  </button>
                  <button onClick={() => setSelected(null)} className="rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-100">{t("common.close")}</button>
                </div>
                <p className="max-w-xs text-end text-[11px] leading-4 text-slate-500">{t("contracts.createContractHint")}</p>
              </div>
            </div>
            {detailsLoading || !selected ? (
              <div className="flex items-center justify-center p-12">
                <PrinterLoader size="sm" label={t("common.loading")} />
              </div>
            ) : (
              <div className="space-y-6 p-5 sm:p-7">
                <section className="grid gap-4 md:grid-cols-4">
                  <Info label={t("machines.manufacturer")} value={selected.manufacturer || "—"} />
                  <Info label={t("machines.model")} value={selected.model || "—"} />
                  <Info label={t("machines.deliveryCounters")} value={selected.deliveryBlack != null || selected.deliveryColor != null ? `${selected.deliveryBlack ?? "—"} / ${selected.deliveryColor ?? "—"}` : "—"} />
                  <Info label={t("machines.printer")} value={selected.isPrinter ? t("common.yes") : t("common.no")} />
                  <Info label={t("machines.status")} value={STATUS_LABELS(t)[selected.currentStatus] || selected.currentStatus} />
                  <Info label={t("machineDetails.currentMeter")} value={selected.meterReadings[0]?.reading?.toLocaleString() || "—"} />
                </section>

                <section className="grid gap-4 lg:grid-cols-2">
                  <Panel title={t("machineDetails.customer")}>
                    {(selected.currentOwner || selected.customerLocation?.customer) ? (
                      <>
                        <Link href={`/customers?q=${encodeURIComponent(selected.currentOwner?.name || selected.customerLocation?.customer.name || "")}`} className="font-semibold text-blue-600 hover:underline">
                          {selected.currentOwner?.name || selected.customerLocation?.customer.name}
                        </Link>
                        {selected.currentOwner?.phone && <span className="ms-2 text-sm text-slate-600" dir="ltr">{selected.currentOwner.phone}</span>}
                      </>
                    ) : (
                      <p className="font-semibold">—</p>
                    )}
                    <p className="mt-1 text-sm text-slate-600">{t("machineDetails.location")}: {selected.customerLocation?.name || "—"}</p>
                    {selected.customerLocation?.address && <p className="text-sm text-slate-500">{selected.customerLocation.address}</p>}
                  </Panel>
                  <Panel title={t("machineDetails.warranty")}>
                    {selected.warranty ? <>
                      <p className={selected.warranty.isExpired || new Date(selected.warranty.endDate) < new Date() ? "font-medium text-red-700" : "font-medium text-emerald-700"}>{selected.warranty.isExpired || new Date(selected.warranty.endDate) < new Date() ? t("machineDetails.notCovered") : t("machineDetails.covered")}</p>
                      <p className="mt-1 text-sm text-slate-600">{t("machineDetails.expires")}: {date(selected.warranty.endDate)}</p>
                    </> : <Empty text={t("machineDetails.noWarranty")} />}
                  </Panel>
                </section>

                <section className="grid gap-4 lg:grid-cols-2">
                  <Panel title={t("machineDetails.contracts")}>
                    {selected.contracts.length ? <div className="space-y-2">{selected.contracts.map(({ id, contract }) => <Link key={id} href={`/contracts?focus=${contract.id}`} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm hover:bg-slate-100"><span className="font-medium text-blue-600">{contract.contractNumber}</span><span>{contract.status} · {date(contract.endDate)}</span></Link>)}</div> : <Empty text={t("machineDetails.noContracts")} />}
                  </Panel>
                  <Panel title={t("machineDetails.meter")}>
                    <p className="mb-2 text-xs text-slate-500">{t("machineDetails.counterHint")}</p>
                    {selected.meterReadings.length ? <div className="space-y-2">{selected.meterReadings.slice(0, 5).map(reading => <div key={reading.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"><span className="font-medium" dir="ltr">{formatNumberAr(reading.reading)}{reading.colorReading != null ? ` / ${formatNumberAr(reading.colorReading)}` : ""}{reading.isRestart ? " ↺" : ""}</span><span>{date(reading.readingDate)} · {reading.source}{reading.amount != null ? ` · ${formatNumberAr(reading.amount)} ${t("machineDetails.egp")}` : ""}</span></div>)}</div> : <Empty text={t("machineDetails.noMeters")} />}
                    <div className="mt-3 space-y-2 rounded-lg border border-slate-200 p-3">
                      <p className="text-sm font-semibold">{t("machineDetails.addReading")}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-slate-600">{t("machineDetails.blackCounter")}
                          <input type="number" min="0" step="1" dir="ltr" value={counter.black} onChange={(e) => setCounter((prev) => ({ ...prev, black: e.target.value }))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                        </label>
                        <label className="text-xs text-slate-600">{t("machineDetails.colorCounter")}
                          <input type="number" min="0" step="1" dir="ltr" value={counter.color} onChange={(e) => setCounter((prev) => ({ ...prev, color: e.target.value }))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                        </label>
                      </div>
                      <label className="block text-xs text-slate-600">{t("machineDetails.unitPrice")}
                        <input type="number" min="0" step="0.01" dir="ltr" value={counter.unitPrice} onChange={(e) => setCounter((prev) => ({ ...prev, unitPrice: e.target.value }))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" placeholder="0.30" />
                      </label>
                      {(() => {
                        const previousReading = selected.meterReadings[0]?.reading ?? null;
                        const current = counter.black === "" ? null : Number(counter.black);
                        const price = counter.unitPrice === "" ? null : Number(counter.unitPrice);
                        // The first reading starts the counter; there is no
                        // distance to bill until there is a reading before it.
                        const difference =
                          current == null || (previousReading == null && !counter.restart)
                            ? null
                            : counter.restart
                              ? current
                              : current - previousReading;
                        const amount = difference != null && price != null ? Math.round(difference * price * 100) / 100 : null;
                        if (difference == null) return null;
                        return (
                          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                            {t("machineDetails.difference")}: <span className="font-bold" dir="ltr">{formatNumberAr(difference)}</span>
                            {price != null && (
                              <>
                                {" × "}
                                <span className="font-bold" dir="ltr">{formatNumberAr(price)}</span>
                                {" = "}
                                <span className="font-bold text-blue-700" dir="ltr">{formatNumberAr(amount ?? 0)}</span> {t("machineDetails.egp")}
                              </>
                            )}
                          </p>
                        );
                      })()}
                      <label className="block text-xs text-slate-600">{t("machineDetails.readingDate")}
                        <DateField value={counter.date} onChange={(iso) => setCounter((prev) => ({ ...prev, date: iso }))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                      </label>
                      <label className="block text-xs text-slate-600">{t("machineDetails.readingNotes")}
                        <input type="text" value={counter.notes} onChange={(e) => setCounter((prev) => ({ ...prev, notes: e.target.value }))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                      </label>
                      <label className="flex items-start gap-2 text-xs text-slate-700">
                        <input type="checkbox" checked={counter.restart} onChange={(e) => setCounter((prev) => ({ ...prev, restart: e.target.checked }))} className="mt-0.5" />
                        <span>{t("machineDetails.restartCounter")}</span>
                      </label>
                      {counterState.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{counterState.error}</p>}
                      {counterState.ok && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{counterState.ok}</p>}
                      {counterResult && counterResult.difference != null && (
                        <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900">
                          {t("machineDetails.readingAmount")}: <span className="font-bold" dir="ltr">{formatNumberAr(counterResult.difference)}</span>
                          {counterResult.unitPrice != null && (
                            <>
                              {" × "}<span className="font-bold" dir="ltr">{formatNumberAr(counterResult.unitPrice)}</span>
                              {" = "}<span className="font-bold" dir="ltr">{formatNumberAr(counterResult.amount ?? 0)}</span> {t("machineDetails.egp")}
                            </>
                          )}
                        </p>
                      )}
                      <button onClick={() => submitCounter(selected.id)} disabled={counterState.saving} className="w-full rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">{counterState.saving ? t("common.saving") : t("machineDetails.addReading")}</button>
                    </div>
                  </Panel>
                </section>

                <Panel title={`${t("machineDetails.service")} · ${formatNumberAr(selected.serviceRequests.filter(r => isOpen(r.status)).length)} ${t("machineDetails.openRequests")}`}>
                  {selected.serviceRequests.length ? <div className="space-y-3">{selected.serviceRequests.map(request => <Link key={request.id} href={`/service-requests?focus=${request.id}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-blue-600">{request.requestNumber}</span><span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{serviceRequestStatusLabel(request.status)}</span></div><p className="mt-1 text-sm text-slate-600">{t("machineDetails.assignedTo")}: {request.engineer?.name || "—"} · {date(request.createdAt)}</p>{request.visits.length > 0 && <p className="mt-1 text-sm text-slate-500">{t("machineDetails.visits")}: {request.visits.length}</p>}</Link>)}</div> : <Empty text={t("machineDetails.noService")} />}
                </Panel>

                <Panel title={t("machineDetails.timeline")}>
                  <div className="space-y-3 border-s border-slate-200 ps-4">{[
                    { id: "created", at: selected.createdAt, title: t("machineDetails.created"), detail: selected.serialNumber },
                    ...selected.history.map(event => ({ id: event.id, at: event.date, title: event.transactionType, detail: event.customer?.name || event.notes || "" })),
                    ...selected.serviceRequests.map(request => ({ id: request.id, at: request.createdAt, title: `${t("machineDetails.request")} ${request.requestNumber}`, detail: serviceRequestStatusLabel(request.status) })),
                    ...selected.serviceRequests.flatMap(request => request.visits.map(visit => ({ id: visit.id, at: visit.visitedAt, title: `${t("machineDetails.visits")} · ${visit.engineer.name}`, detail: visit.resolved ? t("common.resolve") : "" }))),
                  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).map(event => <div key={event.id} className="relative"><span className="absolute -start-[21px] top-1.5 size-2.5 rounded-full bg-blue-500"/><p className="font-medium text-sm">{event.title}</p><p className="text-xs text-slate-500">{date(event.at)} {event.detail && `· ${event.detail}`}</p></div>)}</div>
                </Panel>
              </div>
            )}
          </div>
        </div>
      )}

      <ContractTypeChooser
        open={!!contractFor}
        onClose={() => setContractFor(null)}
        companyId={contractFor?.companyId}
        customerId={contractFor?.currentOwnerId}
        machineId={contractFor?.id}
        value={contractFor?.purchasePrice}
      />

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="machines"
        title={`${t("common.import")} — ${t("machines.title")}`}
        onImported={refresh}
      />

      {blockedMachine && (
        <DeleteBlockedModal
          blockers={blockedMachine.blockers}
          serialNumber={blockedMachine.serialNumber}
          onClose={() => setBlockedMachine(null)}
          onReplace={() => {
            // The machine that was just refused is the one to offer replacing.
            const target = machines.find((m) => m.serialNumber === blockedMachine.serialNumber);
            setBlockedMachine(null);
            if (target) setReplaceMachineId(target.id);
          }}
        />
      )}

      {replaceMachineId && (
        <ReplaceMachineModal
          machineId={replaceMachineId}
          onClose={() => setReplaceMachineId(null)}
          onDone={() => {
            refresh();
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold text-slate-900">{value}</p></div>;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="mb-3 font-semibold text-slate-900">{title}</h3>{children}</section>;
}

function Empty({ text }: { text: string }) {
  return <p className="py-2 text-sm text-slate-500">{text}</p>;
}
