"use client";

import SortableTh from "@/components/SortableTh";
import { arabicFieldError } from "@/lib/arabic-form-validation";
import { useEffect, useMemo, useState } from "react";
import { successMessage } from "@/lib/success-message";
import Link from "next/link";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { buildExportPayload } from "@/lib/entity-columns";
import { duplicateProductMessage } from "@/lib/product-name";
import ImportDialog from "@/components/ImportDialog";
import { Eye, Package, Printer, Pencil, Plus, Save, Trash2, Upload, Wrench } from "lucide-react";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { apiErrorMessage } from "@/lib/api-client";
import { hasProductNameConflict } from "@/lib/product-name-conflict";
import FormModal from "@/components/FormModal";
import StatsCards from "@/components/StatsCards";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { formatNumberAr } from "@/lib/format-number";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { usePermissions } from "@/components/PermissionsProvider";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Company {
  id: string;
  name: string;
  nameAr?: string | null;
}

interface Product {
  id: string;
  name: string;
  description?: string | null;
  productType: string;
  companyId: string;
  company?: Company;
  sku?: string | null;
  egsCode?: string | null;
  brand?: string | null;
  purchasePrice?: number | null;
  wholesalePrice?: number | null;
  retailPrice?: number | null;
  pricingTiers?: Record<string, number | null> | null;
  minStock?: number | null;
  isActive: boolean;
}

const PRICE_TIER_OPTIONS = (t: TFn) => [
  { key: "legacyCustomer", label: t("ui.existingCustomer") },
  { key: "newCustomer", label: t("ui.newCustomer") },
  { key: "jumlaMachines", label: t("ui.jumlaMachinesCo") },
  { key: "jumlaParts", label: t("ui.jumlaSparePartsCo") },
  { key: "sectori", label: t("ui.sectoriCo") },
  { key: "engineer", label: t("ui.engineer") },
] as const;

const emptyPricingTiers = {
  legacyCustomer: "",
  newCustomer: "",
  jumlaMachines: "",
  jumlaParts: "",
  sectori: "",
  engineer: "",
};

const emptyForm = {
  name: "",
  productType: "SPARE_PART",
  companyId: "",
  sku: "",
  egsCode: "",
  purchasePrice: "",
  quantity: "",
  minStock: "",
  pricingTiers: { ...emptyPricingTiers },
  description: "",
};

const TYPE_BADGES: Record<string, string> = {
  SPARE_PART: "bg-orange-100 text-orange-800",
  MACHINE: "bg-blue-100 text-blue-800",
};

export default function ProductsPage() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const askReason = useReasonConfirm();
  const [products, setProducts] = useState<Product[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [inventoryByProduct, setInventoryByProduct] = useState<Record<string, number>>({});
  const [stockDetailsByProduct, setStockDetailsByProduct] = useState<Record<string, Array<{ warehouseName: string; isMain: boolean; companyName: string; quantity: number }>>>({});
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  // Archived products are out of the list and out of the cards by default: the
  // counter said 517 above a table that showed 516, and the extra one was archived.
  const [activeFilter, setActiveFilter] = useState("true");
  const [showForm, setShowForm] = useState(false);
  // The page is readable by roles that may not write to it, so the write
  // buttons follow the permission matrix instead of appearing for everyone.
  const { canAct } = usePermissions();
  const canAdd = canAct("products", "add");
  const canEdit = canAct("products", "edit");
  const canDelete = canAct("products", "delete");
  const [showImport, setShowImport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [viewProduct, setViewProduct] = useState<Product | null>(null);
  const [page, setPage] = useState(1);
  // The order the whole catalogue is read in; alphabetical to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "name", dir: "asc" });
  const PAGE_SIZE = 25;

  const fetchData = async () => {
    try {
      // ?all=true — admins manage inactive products here too.
      const [pRes, cRes, inventoryRes] = await Promise.all([
        fetch(`/api/products?all=true&sort=${encodeURIComponent(sort.field)}&dir=${sort.dir}`, { cache: "no-store" }),
        fetch("/api/companies", { cache: "no-store" }),
        // includeArchived: the list shows archived products too, and their stock is
        // the whole point of the archived view — reading only living products left
        // the archived rows reading 0 while the report said 10 / 5 / 5 / 5.
        fetch("/api/inventory?catalog=true&includeArchived=true", { cache: "no-store" }),
      ]);
      if (!pRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await pRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }
      const [pData, cData, inventoryData] = await Promise.all([pRes.json(), cRes.json(), inventoryRes.json()]);
      setProducts(Array.isArray(pData) ? pData : []);
      setCompanies(Array.isArray(cData) ? cData : []);
      const stockMap: Record<string, number> = {};
      const detailMap: Record<string, Array<{ warehouseName: string; isMain: boolean; companyName: string; quantity: number }>> = {};
      for (const entry of Array.isArray(inventoryData.inventory) ? inventoryData.inventory : []) {
        const qty = Number(entry.quantity || 0);
        stockMap[entry.productId] = (stockMap[entry.productId] ?? 0) + qty;
        if (entry.warehouse?.name) {
          detailMap[entry.productId] = detailMap[entry.productId] ?? [];
          detailMap[entry.productId].push({
            warehouseName: entry.warehouse.name,
            isMain: entry.warehouse.isMain !== false,
            companyName: entry.warehouse.company?.name || "",
            quantity: qty,
          });
        }
      }
      setInventoryByProduct(stockMap);
      setStockDetailsByProduct(detailMap);
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
    // A new order is a new request: the catalogue is ordered on the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort.field, sort.dir]);
  const { refresh, refreshing } = useAutoRefresh(fetchData, ["products", "inventory", "sales", "purchases", "returns", "warehouses"]);

  useAutoAddForm(() => setShowForm(true));

  const filtered = useMemo(() => {
    const seen = new Set<string>();
    return products
      .filter((p) => {
        if (seen.has(p.id)) return false;
        seen.add(p.id);
        return true;
      })
      .filter(
        (p) =>
          (matchesQuery(p.name, search) ||
            matchesQuery(p.sku, search) ||
            matchesQuery(p.egsCode, search)) &&
          (!typeFilter || p.productType === typeFilter) &&
          (!companyFilter || p.companyId === companyFilter) &&
          (!activeFilter || String(p.isActive) === activeFilter)
      );
  }, [products, search, typeFilter, companyFilter, activeFilter]);
  const hasDuplicateName = hasProductNameConflict(products, {
    name: form.name,
    companyId: form.companyId,
    editingId,
  });
  const hasActiveFilters = typeFilter !== "" || companyFilter !== "" || activeFilter !== "" || search !== "";
  // How many of this company's products are archived: the chip only appears
  // when there is something to find.
  const archivedCount = products.filter((p) => p.isActive === false).length;

  const stats = useMemo(() => {
    // The cards sit above the table, so they describe what the table is showing.
    // Reading the unfiltered list made every filter look like it had done nothing.
    const inView = new Set(filtered.map((p) => p.id));
    return {
      total: filtered.length,
      machines: filtered.filter((p) => p.productType === "MACHINE").length,
      spareParts: filtered.filter((p) => p.productType === "SPARE_PART").length,
      stockQty: Object.entries(inventoryByProduct).reduce(
        (sum, [id, qty]) => (inView.has(id) ? sum + (qty || 0) : sum),
        0
      ),
    };
  }, [filtered, inventoryByProduct]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Column order and labels mirror PRODUCT_COLUMNS in import-schemas so that a
  // file exported from one company can be edited and imported straight back
  // without dropping the prices. The lifecycle status is deliberately left out:
  // an import creates active products, and round-tripping a translated
  // "inactive" label would silently archive rows instead of copying them.
  // One payload feeds the workbook, the print button and the importer: the
  // columns come from the shared registry, so the file the page writes is the
  // file the page can read back.
  const exportPayload = () =>
    buildExportPayload(
      "products",
      filtered.map((p) => ({ ...p, __stock: inventoryByProduct[p.id] ?? 0 })),
      locale === "en" ? "en" : "ar",
      { machine: t("products.machine"), sparePart: t("products.sparePart") },
      "products",
    );

  const openCreate = () => {
    setForm({ ...emptyForm, pricingTiers: { ...emptyPricingTiers } });
    setEditingId(null);
    setError("");
    setShowForm(!showForm);
  };

  const openEdit = (product: Product) => {
    setForm({
      name: product.name,
      productType: product.productType,
      companyId: product.companyId,
      sku: product.sku || "",
      egsCode: product.egsCode || "",
      purchasePrice: product.purchasePrice != null ? String(product.purchasePrice) : "",
      quantity: "",
      minStock: product.minStock != null ? String(product.minStock) : "",
      pricingTiers: {
        legacyCustomer: product.pricingTiers?.legacyCustomer != null ? String(product.pricingTiers.legacyCustomer) : "",
        newCustomer: product.pricingTiers?.newCustomer != null ? String(product.pricingTiers.newCustomer) : "",
        jumlaMachines: product.pricingTiers?.jumlaMachines != null ? String(product.pricingTiers.jumlaMachines) : "",
        jumlaParts: product.pricingTiers?.jumlaParts != null ? String(product.pricingTiers.jumlaParts) : "",
        sectori: product.pricingTiers?.sectori != null ? String(product.pricingTiers.sectori) : "",
        engineer: product.pricingTiers?.engineer != null ? String(product.pricingTiers.engineer) : "",
      },
      description: product.description || "",
    });
    setEditingId(product.id);
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // Name the field: «مطلوب» alone was the same word for both.
    const refusal =
      arabicFieldError({ required: true, type: "text", label: t("products.name"), value: form.name }) ??
      arabicFieldError({ required: true, type: "select-one", label: t("common.company"), value: form.companyId });
    if (refusal) {
      setError(refusal);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        ...form,
        ...(editingId ? {} : { quantity: form.quantity === "" ? undefined : Number(form.quantity) }),
        pricingTiers: Object.fromEntries(
          PRICE_TIER_OPTIONS(t).map(({ key }) => [key, form.pricingTiers[key]])
        ),
      };
      const send = (extra: Record<string, unknown> = {}) =>
        fetch(editingId ? `/api/products/${editingId}` : "/api/products", {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, ...extra }),
        });

      let res = await send();
      let data = await res.json().catch(() => null);
      // An opening quantity is an opening entry: the server asks first, and the
      // screen used to just print the refusal and stop — the product could
      // never be saved with a quantity. Now the numbers are put in front of the
      // person and the same request goes again with the confirmation.
      if (!res.ok && data?.code === "OPENING_STOCK_CONFIRMATION_REQUIRED") {
        const opening = (data.openingStock ?? {}) as { quantity?: number; unitCost?: number; value?: number };
        // The save is not running while the question is open: the button used
        // to sit on «جارٍ الحفظ...» behind the dialog.
        setSaving(false);
        const confirmed = await confirmAction({
          title: t("ui.openingStockTitle"),
          message: t("ui.openingStockConfirm", {
            p1: formatNumberAr(Number(opening.quantity ?? 0)),
            p2: formatNumberAr(Number(opening.unitCost ?? 0)),
            p3: formatNumberAr(Number(opening.value ?? 0)),
          }),
          confirmLabel: t("ui.openingStockConfirmAction"),
          dismissOnBackdrop: false,
        });
        if (!confirmed) {
          setError(apiErrorMessage(data, t));
          return;
        }
        setSaving(true);
        res = await send({ confirmOpeningStock: true });
        data = await res.json().catch(() => null);
      }
      if (!res.ok) {
        setError(apiErrorMessage(data, t));
        return;
      }
      setShowForm(false);
      setForm({ ...emptyForm, pricingTiers: { ...emptyPricingTiers } });
      setEditingId(null);
      notifyDataChanged(["products", "inventory", "sales", "purchases", "returns"]);
      const savedProduct = data?.name || form.name || "";
      toastSuccess(
        savedProduct
          ? t("ui.savedP1TheItemP2", { p1: editingId ? t("ui.edit") : "", p2: savedProduct })
          : t("common.savedSuccessfully"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const product = products.find((p) => p.id === id);
    let message = product
      ? `${t("products.deleteConfirm")} (${product.name})`
      : t("products.deleteConfirm");
    // What the confirm says has to be what the route does. An archived product is
    // deleted for good (with whatever stock is left on it), and the old sentence
    // promised «هيتأرشف» while the row disappeared.
    let permanent = product?.isActive === false;
    try {
      const usageRes = await fetch(`/api/products/${id}?usage=1`, { cache: "no-store" });
      if (usageRes.ok) {
        const usage = await usageRes.json().catch(() => null);
        const details: Array<{ label: string; count: number }> = Array.isArray(usage?.usage) ? usage.usage : [];
        const list = details.filter((detail) => detail.count > 0).map((detail) => `${detail.label}: ${detail.count}`).join("، ");
        if (usage?.referenced) {
          permanent = false;
          message = dir === "rtl"
            ? t("ui.productP1IsStillLinked", { p1: product?.name || id, p2: list })
            : `Product "${product?.name || id}" is still referenced (${list}) and will be archived instead of deleted. Continue?`;
        } else {
          permanent = true;
          message = dir === "rtl"
            ? `الصنف «${product?.name || id}» مش مرتبط بأي مستند، وده **حذف نهائي**: بيتشال من الكتالوج ومعاه أي رصيد مخزون متبقي. عشان تأكّد، اكتب اسم الصنف بالحرف في خانة السبب.`
            : `Product "${product?.name || id}" has no documents and will be deleted permanently, together with any stock left on it. Type the product's name to confirm.`;
        }
      }
    } catch {
      // fall back to default confirm message
    }
    let reason = "";
    if (permanent) {
      // A mis-click on the wrong row deleted a real product at 23:34. Typing its
      // name is the one check a mis-click cannot pass; the server checks it too.
      const answer = await askReason({
        title: dir === "rtl" ? "حذف نهائي لصنف" : "Delete a product permanently",
        message,
        reasonLabel: dir === "rtl" ? `اكتب اسم الصنف للتأكيد: ${product?.name ?? ""}` : `Type the product name to confirm: ${product?.name ?? ""}`,
        reasonPlaceholder: product?.name ?? "",
        confirmLabel: dir === "rtl" ? "حذف نهائي" : "Delete permanently",
        dismissOnBackdrop: false,
      });
      if (!answer.confirmed) return;
      if (answer.reason.trim() !== (product?.name ?? "").trim()) {
        toastError(
          dir === "rtl"
            ? `الاسم مش مطابق — مفيش حاجة اتحذفت. اكتب «${product?.name ?? ""}» بالحرف.`
            : `The name does not match — nothing was deleted. Type "${product?.name ?? ""}" exactly.`,
        );
        return;
      }
      reason = answer.reason.trim();
    } else if (!(await confirmAction({ message }))) {
      return;
    }
    const res = await fetch(`/api/products/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmName: product?.name ?? "", reason }),
    });
    const data = await res.json().catch(() => null);
    setError("");
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
      return;
    }
    // The list reads every product, archived ones included, so the row has to
    // be re-read or an archived item still looks like it survived the delete.
    refresh({ force: true });
    notifyDataChanged(["products", "inventory", "sales", "purchases", "returns"]);
    // The server's sentence carries the exact list of what still references it.
    toastSuccess(data?.archived ? (data?.message || t("products.archivedNotice")) : successMessage({ action: "deleted", entity: "صنف", locale }));
  };

  const toggleActive = async (product: Product) => {
    const action = product.isActive ? "deactivate" : "reactivate";
    const approved = await confirmAction({
      message: dir === "rtl"
        ? (action === "deactivate" ? t("ui.doYouWantToDeactivate") : t("ui.doYouWantToReactivate"))
        : (action === "deactivate" ? "Deactivate this product?" : "Reactivate this product?"),
    });
    if (!approved) return;
    const res = await fetch(`/api/products/${product.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !product.isActive }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
      return;
    }
    notifyDataChanged(["products", "inventory", "sales", "purchases", "returns"]);
    // The office toggles several items in a row; the message names the one it changed.
    toastSuccess(successMessage({ action: "saved", entity: "صنف", reference: product.name ?? null, locale }));
  };

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.stock.surface} ${SECTION_THEME.stock.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="stock" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("products.title")}</h1>
          </div>
        </div>
        {canAdd && (
        <button
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
        >
          <Plus size={16} />{t("products.addProduct")}
        </button>
        )}
      </div>

      <StatsCards
        section="stock"
        columns={4}
        stats={[
          { label: t("products.stats.total"), value: formatNumberAr(stats.total), icon: <Package size={18} />, tone: "sky" },
          { label: t("products.stats.machines"), value: formatNumberAr(stats.machines), icon: <Printer size={18} />, tone: "blue" },
          { label: t("products.stats.spareParts"), value: formatNumberAr(stats.spareParts), icon: <Wrench size={18} />, tone: "orange" },
          { label: t("products.stats.stockQty"), value: formatNumberAr(stats.stockQty), icon: <Package size={18} />, tone: "green" },
        ]}
      />

      {error && (
        <div
          className="mb-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="status"
        >
          <span>{error}</span>
          <button onClick={() => setError("")} aria-label={t("common.close")} className="text-inherit">
            ✕
          </button>
        </div>
      )}

      <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); }} title={editingId ? t("products.editProduct") : t("products.addProduct")} wide>
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-1.5">
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-1">{t("products.name")}</label>
                <input id="product-field-1" type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required />
                {error && !form.name.trim() && <p className="text-xs text-red-600" role="alert">{`اكتب «${t("products.name")}»`}</p>}
                {hasDuplicateName && (
                  <p className="text-xs text-amber-700" role="status">{duplicateProductMessage(form.name, locale)}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="type" className="mb-1 block text-sm font-medium text-slate-700">{t("products.type")}</label>
                <select id="type" value={form.productType} onChange={(e) => setForm({ ...form, productType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required>
                  <option value="SPARE_PART">{t("products.sparePart")}</option>
                  <option value="MACHINE">{t("products.machine")}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="company" className="mb-1 block text-sm font-medium text-slate-700">{t("warehouses.company")}</label>
                <select id="company" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required>
                  <option value="">{t("common.selectOption")}</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>{company.nameAr || company.name}</option>
                  ))}
                </select>
                {error && !form.companyId && <p className="text-xs text-red-600" role="alert">{`اختار «${t("common.company")}»`}</p>}
              </div>
              <div className="space-y-1.5">
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-2">SKU</label>
                <input id="product-field-2" type="text" dir="ltr" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div className="space-y-1.5">
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-3">{t("ui.egsCode")}</label>
                <input id="product-field-3" type="text" dir="ltr" value={form.egsCode} onChange={(e) => setForm({ ...form, egsCode: e.target.value })} placeholder={t("ui.optional")} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                <p className="text-[11px] text-slate-500">{t("ui.theProductCodeInThe")}</p>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-slate-50 p-4">
              <h3 className="mb-1 text-sm font-semibold text-slate-700">{t("ui.productPrices")}</h3>
              <p className="mb-3 text-[11px] leading-5 text-slate-500">
                {t("ui.eachPriceIsForA")}
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-4">{t("products.purchasePrice")}</label>
                  <input id="product-field-4" type="number" min="0" step="0.01" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                {!editingId && (
                  <div className="space-y-1.5">
                    <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-5">{t("ui.currentQuantity")}</label>
                    <input id="product-field-5" type="number" min="0" step="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-6">{t("ui.minimumStock")}</label>
                  <input id="product-field-6" type="number" min="0" step="1" placeholder="5" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-slate-500">{t("ui.aLowStockWarningAppears")}</p>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-slate-50 p-4">
              <h3 className="mb-3 text-sm font-semibold text-slate-700">{t("ui.salePricesByCustomerTier")}</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {PRICE_TIER_OPTIONS(t).map(({ key, label }) => (
                  <div key={key} className="space-y-1.5">
                    <label className="mb-1 block text-xs font-medium text-slate-600" htmlFor={`product-tier-${key}`}>{label}</label>
                    <input id={`product-tier-${key}`} type="number" min="0" step="0.01" value={form.pricingTiers[key] ?? ""} onChange={(e) => setForm({ ...form, pricingTiers: { ...form.pricingTiers, [key]: e.target.value } })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="product-field-8">{t("products.description")}</label>
              <input id="product-field-8" type="text" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>

            <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
              <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
            </div>
          </form>
      </FormModal>

      <FormModal open={!!viewProduct} onClose={() => setViewProduct(null)} title={t("common.view") + " — " + (viewProduct?.name ?? "")} wide>
        {viewProduct && (
          <div className="mb-3">
            <Link href={`/inventory?product=${viewProduct.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
              {t("ui.itsStockRowsInThe")}
            </Link>
          </div>
        )}
        {viewProduct && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <p className="text-xs font-medium text-slate-500">{t("products.name")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.name}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">SKU</p>
                <p className="mt-1 text-sm text-slate-800" dir="ltr">{viewProduct.sku || "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("products.type")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.productType === "MACHINE" ? t("products.machine") : t("products.sparePart")}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("products.purchasePrice")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.purchasePrice != null ? formatNumberAr(viewProduct.purchasePrice) : "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("products.wholesalePrice")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.pricingTiers?.jumlaMachines != null ? formatNumberAr(Number(viewProduct.pricingTiers.jumlaMachines)) : "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("products.retailPrice")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.pricingTiers?.newCustomer != null ? formatNumberAr(Number(viewProduct.pricingTiers.newCustomer)) : "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("ui.availableQuantityAllWarehouses")}</p>
                <p className="mt-1 text-sm font-semibold text-slate-800">{inventoryByProduct[viewProduct.id] ?? 0}</p>
                {(stockDetailsByProduct[viewProduct.id]?.length ?? 0) > 0 && (
                  <p className="mt-1 text-xs text-slate-500">
                    {stockDetailsByProduct[viewProduct.id]
                      .map((d) => `${d.warehouseName}${d.companyName ? ` (${d.companyName})` : ""}: ${d.quantity}`)
                      .join(" • ")}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{t("common.status")}</p>
                <p className="mt-1 text-sm text-slate-800">{viewProduct.isActive ? t("common.active") : t("common.inactive")}</p>
              </div>
            </div>
          </div>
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
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput value={search} onChange={setSearch} placeholder={`${t("common.search")} ${t("products.title")}`} />
            {/* A filtered list has to say how much it found. */}
            <span className="mt-1 block text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: filtered.length })}</span>
          </div>
          <FilterSelect value={typeFilter} onChange={(v) => { setTypeFilter(v); setPage(1); }} options={[{ value: "SPARE_PART", label: t("products.sparePart") }, { value: "MACHINE", label: t("products.machine") }]} allLabel={`${t("products.type")} — ${t("common.all")}`} className="md:w-44" />
          {/* «غير نشط» read as a state, not as a place to find what the list hid:
              an archived product had no way back on screen, so it could not be
              found, reactivated or deleted. The filter says «مؤرشف», and when any
              exist a chip names how many and opens them in one click. */}
          <FilterSelect value={activeFilter} onChange={(v) => { setActiveFilter(v); setPage(1); }} options={[{ value: "true", label: t("common.active") }, { value: "false", label: t("products.archived") }]} allLabel={`${t("common.status")} — ${t("common.all")}`} className="md:w-36" />
          {archivedCount > 0 && activeFilter !== "false" && (
            <button
              type="button"
              onClick={() => { setActiveFilter("false"); setPage(1); }}
              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              {t("ui.p1ArchivedShowThem", { p1: archivedCount })}
            </button>
          )}
          {hasActiveFilters && (<button onClick={() => { setSearch(""); setTypeFilter(""); setCompanyFilter(""); setActiveFilter(""); }} className="text-sm text-slate-500 underline transition hover:text-slate-700">{t("common.resetFilters")}</button>)}
          <TablePrintButton page="products" title={t("products.title")} filename="products" getRows={exportPayload} />
          <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0"><RefreshButton onRefresh={refresh} refreshing={refreshing} /><ExportButton filename="products" getExport={exportPayload} disabled={filtered.length === 0} />
            <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 border border-gray-300 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 transition hover:bg-gray-50">
              <Upload size={14} />{t("common.import")}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="bg-slate-50">
              <tr>
                <SortableTh label={t("products.name")} field="name" current={sort} className="px-4 py-3 text-start text-sm font-semibold text-slate-600" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "name", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                <th className="px-4 py-3 text-start text-sm font-semibold text-slate-600">{t("products.type")}</th>
                <th className="px-4 py-3 text-start text-sm font-semibold text-slate-600">{t("warehouses.company")}</th>
                <SortableTh label={t("products.sku")} field="sku" current={sort} className="px-4 py-3 text-start text-sm font-semibold text-slate-600" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "sku", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                <SortableTh label={t("products.purchasePrice")} field="purchasePrice" current={sort} className="px-4 py-3 text-start text-sm font-semibold text-slate-600" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "purchasePrice", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                <th className="px-4 py-3 text-start text-sm font-semibold text-slate-600">{t("ui.availableQuantityAllWarehouses")}</th>
                <th className="px-4 py-3 text-start text-sm font-semibold text-slate-600">{t("common.status")}</th>
                <th className="px-4 py-3 text-start text-sm font-semibold text-slate-600">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="p-0"><ListSkeleton columns={8} /><SlowRequestHint /></td></tr>
              ) : loadError ? (
                <tr><td colSpan={8} className="p-0"><ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} /></td></tr>
              ) : products.length === 0 ? (
                <tr><td colSpan={8} className="py-8 text-center text-sm text-slate-400">{t("common.noData")}</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={8} className="py-8 text-center text-sm text-slate-400">{t("common.noData")}</td></tr>
              ) : (
                paged.map((product) => (
                  <tr key={product.id} className={`transition hover:bg-slate-50 ${product.isActive ? "" : "opacity-60"}`}>
                    <td className="px-4 py-3 text-sm font-medium text-slate-800">
                      <button
                        onClick={() => setViewProduct(product)}
                        className="block max-w-[18rem] truncate text-start text-blue-700 hover:underline"
                        title={product.name}
                      >
                        {product.name}
                      </button>
                    </td>
                    <td className="px-4 py-3"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${TYPE_BADGES[product.productType] || ""}`}>{product.productType === "MACHINE" ? t("products.machine") : t("products.sparePart")}</span></td>
                    <td className="px-4 py-3 text-sm text-slate-600">{product.company?.nameAr || product.company?.name || "—"}</td>
                    <td className="px-4 py-3 text-sm text-slate-600"><span dir="ltr">{product.sku || "—"}</span></td>
                    <td className="px-4 py-3 text-sm text-slate-600">{product.purchasePrice != null ? formatNumberAr(product.purchasePrice) : "—"}</td>
                    <td className="px-4 py-3 text-sm">
                      {(() => {
                        const qty = inventoryByProduct[product.id] ?? 0;
                        const details = stockDetailsByProduct[product.id] ?? [];
                        const mainQty = details.filter((d) => d.isMain).reduce((s, d) => s + d.quantity, 0);
                        const otherQty = qty - mainQty;
                        return (
                          <div className="space-y-0.5">
                            <span
                              title={details.map((d) => `${d.warehouseName}: ${d.quantity}`).join(" | ")}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${qty > 0 ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}
                            >
                              {qty}
                            </span>
                            {details.length > 1 && (
                              <div className="text-[11px] text-slate-500">
                                {t("ui.mainP1BranchP2", { p1: mainQty, p2: otherQty })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3"><button onClick={() => toggleActive(product)} title={dir === "rtl" ? (product.isActive ? "إيقاف تفعيل المنتج" : "إعادة تفعيل المنتج") : (product.isActive ? "Deactivate product" : "Reactivate product")} className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${product.isActive ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>{product.isActive ? t("common.active") : t("common.inactive")}</button></td>
                    <td className="px-4 py-3"><div className="flex gap-2"><button onClick={() => setViewProduct(product)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"><Eye size={14} />{t("common.view")}</button>{canEdit && <button onClick={() => openEdit(product)} className="text-sm font-medium text-sky-600 hover:text-sky-800"><Pencil size={14} className="me-1 inline-block" />{t("common.edit")}</button>}{canDelete && <button onClick={() => handleDelete(product.id)} className="text-sm font-medium text-red-600 hover:text-red-800"><Trash2 size={14} className="me-1 inline-block" />{t("common.delete")}</button>}</div></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-200 bg-slate-50/60 p-3"><Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} /></div>
      </div>

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="products"
        title={`${t("common.import")} — ${t("products.title")}`}
        onImported={refresh}
      />
    </div>
  );
}
