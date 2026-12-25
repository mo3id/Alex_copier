"use client";

import { useEffect, useRef, useState } from "react";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { formatNumberAr } from "@/lib/format-number";
import TablePrintButton from "@/components/TablePrintButton";
import Link from "next/link";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import ExportButton, { type ExportPayload } from "@/components/ExportButton";
import PrinterLoader from "@/components/PrinterLoader";
import { useConfirm, useToast } from "@/components/UIProvider";
import { usePermissions } from "@/components/PermissionsProvider";
import { useRouter } from "next/navigation";
import { useResolvedUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import { apiErrorMessage } from "@/lib/api-client";
import { firstStockMovementError, validateStockMovementForm, type StockMovementErrors } from "@/lib/stock-movement-form";
import { AlertTriangle, Boxes, Package, Plus, Save, Trash2, TrendingDown, Warehouse, X } from "lucide-react";
import SubmitButton from "@/components/SubmitButton";
import SelectWithAdd from "@/components/SelectWithAdd";
import NameText from "@/components/NameText";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { effectiveMinStock, stockLevel } from "@/lib/stock-level";

interface InventoryItem {
  id: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  product?: { id: string; name: string; sku?: string | null; productType: string; purchasePrice?: number | null; minStock?: number | null; isActive?: boolean };
  warehouse?: { id: string; name: string; companyId?: string };
}
interface Warehouse { id: string; name: string; companyId?: string; }
interface Product { id: string; name: string; sku?: string | null; productType: string; }
interface Company { id: string; name: string; nameAr?: string | null; }

interface StockMovementForm {
  warehouseId: string;
  productId: string;
  quantity: number;
  movementType: string;
  notes: string;
}

const MOVEMENT_LABELS = (t: TFn): Record<string, string> => ({
  OPENING_IN: t("ui.openingBalance_2"),
  PURCHASE_IN: t("ui.purchase"),
  INTER_COMPANY_IN: t("ui.interCompany"),
  INTER_COMPANY_OUT: t("ui.interCompanyOut"),
  SALE_OUT: t("ui.salesOut"),
  ENGINEER_CUSTODY_OUT: t("ui.engineerCustodyOut"),
  ENGINEER_RETURN: t("ui.engineerReturn"),
  CONSUMED: t("ui.consumed"),
  SCRAP: t("ui.scrapped"),
  ADJUSTMENT: t("ui.outAdjustmentShortage"),
  ADJUSTMENT_IN: t("ui.inAdjustmentSurplus"),
});

export default function InventoryPage() {
  const { t, dir } = useI18n();
  
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();
  const { canAct } = usePermissions();
  const canDelete = canAct("inventory", "delete");
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  // `ready` matters here: the first request has to carry ?product= already, or
  // a slower unfiltered response can land on top of the filtered one.
  const [urlParams, urlParamsReady] = useResolvedUrlParams(["q", "filter", "product"]);
  const router = useRouter();
  const [search, setSearchInput] = useSearchWithDefault(urlParams.q ?? "");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  // "" | "low" | "out" | "negative"; the dashboard alert links here with ?filter=low.
  const [stockFilterOverride, setStockFilterOverride] = useState<string | null>(null);
  const stockFilter = stockFilterOverride ?? (["low", "out", "negative"].includes(urlParams.filter ?? "") ? (urlParams.filter as string) : "");
  const setStockFilter = (value: string) => setStockFilterOverride(value);
  const [showForm, setShowForm] = useState(false);
  // The form opens below the cards, out of sight of the button that opened it:
  // three real clicks on «إضافة حركة مخزون» produced a form the person could not
  // see, which reads as a button that does nothing. Opening scrolls to it.
  const formRef = useRef<HTMLDivElement | null>(null);
  const openMovementForm = (movementType?: string) => {
    if (movementType) setForm((current) => ({ ...current, movementType }));
    setShowForm(true);
  };
  useEffect(() => {
    if (showForm) formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [showForm]);
  const [form, setForm] = useState<StockMovementForm>({
    warehouseId: "",
    productId: "",
    quantity: 1,
    movementType: "PURCHASE_IN",
    notes: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<StockMovementErrors>({});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [serverStats, setServerStats] = useState<{ items: number; totalQty: number; warehouses: number; outOfStock: number; negative: number; shown?: number; shownQty?: number } | null>(null);
  const PAGE_SIZE = 25;

  // The list, its count and its cards all come from one server query, so a
  // heading and the rows under it can never disagree.
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = inventory;
  const negativeOnly = stockFilter === "negative";
  const stats = serverStats ?? {
    items: total,
    totalQty: 0,
    warehouses: warehouses.length,
    outOfStock: 0,
    negative: 0,
  };

  // The banner names the product when the catalogue has it, so the page says
  // what it is showing instead of only that it is showing less.
  const productFilterName = urlParams.product
    ? products.find((product) => product.id === urlParams.product)?.name ||
      inventory.find((item) => item.productId === urlParams.product)?.product?.name ||
      ""
    : "";

  const exportInventory = async (): Promise<ExportPayload> => {
    const rows: InventoryItem[] = [];
    const pageSize = 500;
    for (let index = 0; index < 40; index += 1) {
      const res = await fetch(inventoryQuery(index + 1, pageSize), { cache: "no-store" });
      if (!res.ok) break;
      const body = (await res.json()) as { items?: InventoryItem[]; total?: number };
      const batch = Array.isArray(body?.items) ? body.items : [];
      rows.push(...batch);
      if (batch.length < pageSize || rows.length >= (body?.total ?? 0)) break;
    }
    return {
    headers: [
      t("inventory.product"),
      t("inventory.product") + " SKU",
      t("inventory.warehouse"),
      t("common.company"),
      t("inventory.quantity"),
      t("inventory.purchasePrice"),
      t("inventory.stockValue"),
      t("inventory.reorderLevel"),
    ],
    columnTypes: ["text", "text", "text", "text", "number", "number", "number", "number"],
    rows: rows.map((item) => {
      const unitCost = item.product?.purchasePrice;
      const company = companies.find((entry) => entry.id === item.warehouse?.companyId);
      return [
        item.product?.name || item.productId,
        item.product?.sku || "",
        item.warehouse?.name || item.warehouseId,
        (dir === "rtl" ? company?.nameAr || company?.name : company?.name) || "",
        String(item.quantity),
        unitCost == null ? "" : String(unitCost),
        unitCost == null ? "" : (unitCost * item.quantity).toFixed(2),
        String(effectiveMinStock(item.product?.minStock)),
      ];
    }),
    };
  };

  const inventoryQuery = (pageNumber: number, pageSize: number) => {
    const params = new URLSearchParams({ page: String(pageNumber), pageSize: String(pageSize), catalog: "true" });
    if (companyFilter) params.set("company", companyFilter);
    if (warehouseFilter) params.set("warehouse", warehouseFilter);
    if (search.trim()) params.set("q", search.trim());
    if (stockFilter) params.set("stock", stockFilter);
    // A product's record links here with ?product=<id>.
    if (urlParams.product) params.set("product", urlParams.product);
    return `/api/inventory?${params.toString()}`;
  };

  // Only the newest request may paint the screen. Without this, a refresh that
  // started before the URL filter was known can land after the filtered one and
  // quietly replace one product's rows with the whole catalogue.
  const requestSeq = useRef(0);
  const fetchInventory = () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    Promise.all([
      fetch(inventoryQuery(page, PAGE_SIZE), { cache: "no-store" }),
      fetch("/api/companies"),
    ])
      .then(async ([inventoryRes, companiesRes]) => {
        const data = await inventoryRes.json();
        const companyData = await companiesRes.json();
        if (seq !== requestSeq.current) return;
        setInventory(Array.isArray(data?.items) ? data.items : []);
        setTotal(Number(data?.total) || 0);
        setServerStats(data?.stats ?? null);
        setWarehouses(Array.isArray(data?.warehouses) ? data.warehouses : []);
        setProducts(Array.isArray(data?.products) ? data.products : []);
        setCompanies(Array.isArray(companyData) ? companyData : []);
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  };

  useEffect(() => {
    // Wait for the URL params: firing before they are read sends the request
    // without ?product=, and the screen then shows the whole catalogue.
    if (!urlParamsReady) return;
    fetchInventory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlParamsReady, page, companyFilter, warehouseFilter, stockFilter, search, urlParams.product]);
  const { refresh, refreshing } = useAutoRefresh(fetchInventory, ["inventory", "products", "purchases", "returns", "warehouses", "sales"]);

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // The rules live in one place and the first one is said out loud: a small
    // red line above a form this long read as a dead button (measured: three
    // tries, no movement, no message).
    const nextErrors = validateStockMovementForm(form, t);
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      toastError(firstStockMovementError(nextErrors) ?? t("common.error"));
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      const response = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        toastError(apiErrorMessage(data, t));
        return;
      }
      setForm({ warehouseId: "", productId: "", quantity: 1, movementType: "PURCHASE_IN", notes: "" });
      setShowForm(false);
      refresh();
      notifyDataChanged(["inventory", "products", "warehouses"]);
      toastSuccess(t("common.savedSuccessfully"));
    } catch {
      // A dropped request used to leave the button spinning forever with no
      // message, so every later click hit a disabled button.
      toastError(t("ui.couldNotSaveTheMovement"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div dir={dir} className="space-y-5">
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${SECTION_THEME.stock.border} ${SECTION_THEME.stock.surface}`}>
        <div>
          <div className="flex items-center gap-2">
            <SectionIcon section="stock" size="sm" />
            <p className="text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">ERP</p>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{t("inventory.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* An adjustment is a stock movement like any other, but it is the one
              the product-archive refusal sends the accountant to, so it has its
              own way in: the form opens already on «تسوية وارد». */}
          <button
            type="button"
            onClick={() => openMovementForm("ADJUSTMENT_IN")}
            aria-label={t("ui.stockAdjustment")}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900 shadow-sm transition hover:bg-amber-100"
          >
            <TrendingDown size={16} />{t("ui.stockAdjustment")}
          </button>
          <button
            type="button"
            onClick={() => (showForm ? setShowForm(false) : openMovementForm())}
            aria-expanded={showForm}
            aria-controls="stock-movement-form"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
          >
            {showForm ? <X size={16} /> : <Plus size={16} />}
            {showForm ? t("ui.closeTheMovementForm") : t("inventory.addStockMovement")}
          </button>
        </div>
      </div>

      {/* These five are the whole stock, never the filtered slice: a shortage
          does not stop existing because someone narrowed the table. */}
      <StatsCards
        section="stock"
        columns={5}
        stats={[
          { label: t("inventory.stats.items"), value: formatNumberAr(stats.items), icon: <Package size={18} />, tone: "sky" },
          { label: t("inventory.stats.totalQty"), value: formatNumberAr(stats.totalQty), icon: <Boxes size={18} />, tone: "green" },
          { label: t("inventory.stats.warehouses"), value: formatNumberAr(stats.warehouses), icon: <Warehouse size={18} />, tone: "purple" },
          { label: t("inventory.stats.outOfStock"), value: formatNumberAr(stats.outOfStock), icon: <AlertTriangle size={18} />, tone: "amber" },
          // Kept apart from "out of stock": zero is a shortage, below zero is a
          // deficit the books still carry until a purchase covers it.
          { label: t("inventory.stats.negativeStock"), value: formatNumberAr(stats.negative), icon: <TrendingDown size={18} />, tone: "rose" },
        ]}
      />

      {stats.negative > 0 && !negativeOnly && (
        <div className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm leading-6 text-rose-800">{t("inventory.negativeHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => { setStockFilter("negative"); setPage(1); }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-700"
            >
              <TrendingDown size={14} />{t("inventory.showNegativeOnly")}
            </button>
            <Link
              href="/reports/negative-stock"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              {t("reports.negativeStockReport")}
            </Link>
          </div>
        </div>
      )}

      {showForm && (
        <div ref={formRef} id="stock-movement-form" className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">{t("inventory.stockMovement")}</h2>
          </div>
          <form noValidate onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="inv-warehouse" className="block text-sm font-medium text-slate-700">{t("inventory.warehouse")} *</label>
              <select
                id="inv-warehouse"
                value={form.warehouseId}
                onChange={(e) => {
                  setForm({ ...form, warehouseId: e.target.value });
                  if (e.target.value) setFieldErrors((prev) => ({ ...prev, warehouseId: undefined }));
                }}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-100"
                required
              ><option value="">{t("common.selectOption")}</option>{warehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select>
              {fieldErrors.warehouseId && <p className="text-xs text-red-600" role="alert">{fieldErrors.warehouseId}</p>}
            </div>
            <div className="space-y-1.5">
            <SelectWithAdd
              label={`${t("inventory.product")} *`}
              value={form.productId}
              onChange={(v) => {
                setForm({ ...form, productId: v });
                if (v) setFieldErrors((prev) => ({ ...prev, productId: undefined }));
              }}
              options={products.map((product) => ({ value: product.id, label: `${product.name}${product.sku ? ` · ${product.sku}` : ""}` }))}
              placeholder={t("common.selectOption")}
              required
              quickAddTitle={t("ui.addANewProduct")}
              quickAddFields={[
                {
                  key: "companyId",
                  label: t("ui.company_3"),
                  type: "select",
                  required: true,
                  options: companies.map((c) => ({ value: c.id, label: c.name })),
                  colSpan: 2,
                },
                { key: "name", label: t("ui.productName"), required: true, colSpan: 2 },
                {
                  key: "productType",
                  label: t("ui.productType"),
                  type: "select",
                  required: true,
                  options: [
                    { value: "SPARE_PART", label: t("ui.sparePart") },
                    { value: "MACHINE", label: t("ui.machine_2") },
                  ],
                  colSpan: 1,
                },
                { key: "sku", label: t("ui.itemCodeSku"), colSpan: 1 },
                { key: "purchasePrice", label: t("ui.purchasePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                { key: "retailPrice", label: t("ui.retailPrice"), type: "number", placeholder: "0.00", colSpan: 1 },
              ]}
              quickAddDefaults={{
                companyId: (() => {
                  const selectedWh = warehouses.find((w) => w.id === form.warehouseId);
                  return selectedWh?.companyId || (companies[0]?.id ?? "");
                })(),
                productType: "SPARE_PART",
              }}
              quickAddEndpoint="/api/products"
              notifyEntities={["products", "inventory"]}
              onQuickAddSuccess={(item) => {
                setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                setForm((f) => ({ ...f, productId: item.id }));
                setFieldErrors((prev) => ({ ...prev, productId: undefined }));
                toastSuccess(t("ui.theProductWasAdded"));
              }}
            />
            {fieldErrors.productId && <p className="text-xs text-red-600" role="alert">{fieldErrors.productId}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="inv-quantity" className="block text-sm font-medium text-slate-700">{t("inventory.quantity")} *</label>
              <input
                id="inv-quantity"
                type="number"
                min="1"
                value={form.quantity}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setForm({ ...form, quantity: val });
                  if (val > 0) setFieldErrors((prev) => ({ ...prev, quantity: undefined }));
                }}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-100"
                required
              />
              {fieldErrors.quantity && <p className="text-xs text-red-600" role="alert">{fieldErrors.quantity}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="movementType" className="block text-sm font-medium text-slate-700">{t("inventory.movementType")}</label>
              <select id="movementType"
                value={form.movementType}
                onChange={(e) => setForm({ ...form, movementType: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-100"
              >
                {Object.entries(MOVEMENT_LABELS(t)).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>
            {/* «رصيد افتتاحي» here records units, not value: the entry is posted
                once from the opening-balances screen. Saying so, with the way
                there, beats letting the storekeeper find out from a report
                later that his stock never reached the books. */}
            {form.movementType === "OPENING_IN" && (
              <div className="md:col-span-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
                <p className="font-semibold">{t("ui.openingInIsNotAnEntryTitle")}</p>
                <p className="mt-1 text-xs leading-6">{t("ui.openingInIsNotAnEntryBody")}</p>
                <Link
                  href="/accounts/opening-balances"
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  {t("ui.goToOpeningBalances")}
                </Link>
              </div>
            )}
            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">
                {t("common.notes")}
                {/* An adjustment is the one movement with no document behind it,
                    so its reason is required — say it on the field, not after the
                    request comes back. */}
                {(form.movementType === "ADJUSTMENT" || form.movementType === "ADJUSTMENT_IN") && " *"}
              </label>
              <textarea
                value={form.notes}
                onChange={(e) => {
                  setForm({ ...form, notes: e.target.value });
                  if (e.target.value.trim()) setFieldErrors((prev) => ({ ...prev, notes: undefined }));
                }}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-100"
                rows={3}
              />
              {fieldErrors.notes && <p className="text-xs text-red-600" role="alert">{fieldErrors.notes}</p>}
            </div>
            <div className="md:col-span-2 flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setShowForm(false)} className="rounded-xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-200">
                {t("common.cancel")}
              </button>
              <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-emerald-600 hover:bg-emerald-700 text-white"><Save size={16} /></SubmitButton>
            </div>
          </form>
        </div>
      )}

      {urlParams.product && (
        <div className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {productFilterName
              ? t("ui.showingStockRowsOfProduct", { p1: productFilterName })
              : t("ui.showingOneProductSStock")}
          </span>
          <button
            type="button"
            onClick={() => router.replace("/inventory")}
            className="self-start text-xs font-semibold text-sky-700 underline"
          >
            {t("ui.showAllStock")}
          </button>
        </div>
      )}

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:flex-wrap md:items-center">
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput value={search} onChange={setSearchInput} placeholder={`${t("common.search")} ${t("inventory.product")} / SKU...`} />
          </div>
          <FilterSelect value={warehouseFilter} onChange={(v) => { setWarehouseFilter(v); setPage(1); }} options={warehouses.map((w) => ({ value: w.id, label: w.name }))} allLabel={`${t("inventory.warehouse")} — ${t("common.all")}`} className="md:w-44" />
          <button
            onClick={() => { setStockFilter(negativeOnly ? "" : "negative"); setPage(1); }}
            aria-pressed={negativeOnly}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition ${negativeOnly ? "border-rose-300 bg-rose-100 text-rose-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            <TrendingDown size={15} />{t("inventory.showNegativeOnly")}
          </button>
          <button
            onClick={() => { setStockFilter(stockFilter === "low" ? "" : "low"); setPage(1); }}
            aria-pressed={stockFilter === "low"}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition ${stockFilter === "low" ? "border-orange-300 bg-orange-100 text-orange-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            <AlertTriangle size={15} />{t("inventory.showLowOnly")}
          </button>
          <button
            onClick={() => { setStockFilter(stockFilter === "out" ? "" : "out"); setPage(1); }}
            aria-pressed={stockFilter === "out"}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition ${stockFilter === "out" ? "border-slate-400 bg-slate-200 text-slate-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            <Package size={15} />{t("inventory.showOutOnly")}
          </button>
          {(search !== "" || warehouseFilter !== "" || companyFilter !== "" || stockFilter !== "") && (
            <button onClick={() => { setSearchInput(null); setWarehouseFilter(""); setCompanyFilter(""); setStockFilter(""); }} className="text-sm text-slate-500 underline transition hover:text-slate-700">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
            <span className="text-xs text-slate-500">
              {t("ui.shownOfTotal", {
                p1: formatNumberAr((serverStats?.shown ?? total)),
                p2: formatNumberAr((serverStats?.items ?? total)),
              })}
            </span>
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="inventory" title={t("inventory.title")} filename="inventory" getRows={exportInventory} />
            <ExportButton filename="inventory" getExport={exportInventory} disabled={total === 0} />
          </div>
        </div>
        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <PrinterLoader size="md" label={t("common.loading")} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead className="bg-slate-50">
                <tr>
                  <th className="text-start px-4 py-3 text-sm font-semibold text-slate-600">{t("inventory.product")}</th>
                  <th className="text-start px-4 py-3 text-sm font-semibold text-slate-600">{t("inventory.warehouse")}</th>
                  <th className="text-start px-4 py-3 text-sm font-semibold text-slate-600">{t("inventory.quantity")}</th>
                  {canDelete && <th className="text-start px-4 py-3 text-sm font-semibold text-slate-600">{t("common.actions")}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
              {paged.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {paged.map((item) => (
                  <tr key={item.id} className="transition hover:bg-slate-50">
                    <td className="px-4 py-3 text-sm font-medium text-slate-800">
                      <NameText text={item.product?.name || item.productId} maxWidth="16rem" />
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">{item.warehouse?.name || item.warehouseId}</td>
                    <td className="px-4 py-3 text-sm">
                      {/* Negative is its own state, not "low": the balance is a real
                          deficit that a purchase has to cover. */}
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${item.quantity < 0 ? "bg-rose-100 text-rose-800 ring-1 ring-rose-300" : item.quantity > 10 ? "bg-emerald-100 text-emerald-700" : item.quantity > 0 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                        {item.quantity}
                        {item.quantity < 0 && <span className="text-[10px] font-bold uppercase">({t("inventory.negativeShort")})</span>}
                      </span>
                    </td>
                    {canDelete && (
                    <td className="px-4 py-3 text-sm">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!(await confirmAction({ message: t("ui.areYouSureYouWant_11", { p1: item.product?.name || item.productId, p2: item.warehouse?.name || item.warehouseId }) }))) return;
                          const res = await fetch(`/api/inventory?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
                          const payload = await res.json().catch(() => null);
                          if (!res.ok) {
                            toastError(apiErrorMessage(payload, t));
                            return;
                          }
                          toastSuccess(t("common.deletedSuccessfully"));
                          refresh();
                          notifyDataChanged(["inventory", "warehouses"]);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"
                        title={t("common.delete")}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 size={13} />
                        {t("common.delete")}
                      </button>
                    </td>
                    )}
                  </tr>
                ))}
                {inventory.length === 0 && (
                  <tr>
                    <td colSpan={canDelete ? 4 : 3} className="px-4 py-8 text-center text-sm text-slate-400">
                      {negativeOnly ? t("inventory.negativeEmpty") : t("common.noData")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-slate-200 bg-slate-50/60 p-3">
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
        </div>
      </div>
    </div>
  );
}
