"use client";

import SortableTh from "@/components/SortableTh";
import { purchaseOrderTotals } from "@/lib/purchase-order-preview";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import { formatEgyptDateISO } from "@/lib/datetime";
import { appendRow, nextRowId, removeRowAt } from "@/lib/sales-item-rows";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { successMessage } from "@/lib/success-message";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import { Eye, PackageCheck, Pencil, Plus, Printer, Save, ShoppingCart, Trash2, Truck, Wallet, X } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import ProductFormModal from "@/components/ProductFormModal";
import StatsCards from "@/components/StatsCards";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import PrintMenu from "@/components/PrintMenu";
import { printInvoiceDocument } from "@/lib/print-document";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { apiErrorMessage, noAnswerMessage } from "@/lib/api-client";
import { apiFetch } from "@/lib/fetch-client";
import SubmitButton from "@/components/SubmitButton";
import { DateTimeCell } from "@/components/DateTimeCell";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { displayOrderReference } from "@/lib/order-reference";
import { usePermissions } from "@/components/PermissionsProvider";
import { previewPurchaseTotals } from "@/lib/purchase-pricing";
import { formatNumberAr } from "@/lib/format-number";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import DateField from "@/components/DateField";

interface Supplier { id: string; name: string; companyId?: string; }
interface Company { id: string; name: string; }
interface Customer { id: string; name: string; }
interface Product {
  id: string; name: string; companyId?: string;
  pricingTiers?: Record<string, number>; wholesalePrice?: number | null; retailPrice?: number | null; purchasePrice?: number | null;
}
interface PurchaseItem { id: string; productId: string; quantity: number; unitPrice: number; product: Product; }
interface PurchaseOrder {
  id: string; companyId: string; supplierId: string; status: string; total: number; notes: string | null;
  orderDate: string; createdAt: string; supplier: Supplier; company?: Company; items: PurchaseItem[];
  paymentMethod?: string; paymentStatus?: string; paidAmount?: number; invoiceNumber?: string | null; orderNumber?: string | null;
  discountType?: string | null; discountValue?: number; discountAmount?: number; shippingCost?: number; shippingTreasuryId?: string | null; paymentTreasuryId?: string | null;
}
interface ItemRow {
  /** Stable identity, so deleting a line does not move the others onto it. */
  rowId: string;
  productId: string;
  quantity: string;
  unitPrice: string;
  /** The store this line is received into; empty means the company's main one. */
  warehouseId: string;
}

const blankItemRow = (): ItemRow => ({
  rowId: nextRowId(),
  productId: "",
  quantity: "",
  unitPrice: "",
  warehouseId: "",
});

interface PriceHistory {
  lastSalePrice: number | null;
  lastSaleTier: string | null;
  lastSaleAt: string | null;
  lastPurchasePrice: number | null;
  lastPurchaseAt: string | null;
}
interface InterCompanyItem { id: string; productId: string; product: Product | null; quantity: number; unitPrice: number; }
interface InterCompanyInvoice {
  id: string; invoiceNumber: string; total: number; invoiceDate: string; createdAt: string; notes: string | null;
  fromCompany: Company; toCompany: Company; items: InterCompanyItem[]; internalPaymentMethod?: string;
  internalPaidAmount?: number; salesOrderId?: string | null;
  customer?: { id: string; name: string } | null;
  engineer?: { id: string; name: string } | null;
  orderType?: string; paymentMethod?: string; paidAmount?: number; taxRate?: number; discount?: number; discountType?: string;
}
interface InterRow { rowId: string; productId: string; quantity: string; internalPrice: string; customerPrice: string; costPrice: string; }
const blankInterRow = (): InterRow => ({ rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" });
interface PurchasesListResponse {
  orders: PurchaseOrder[];
  total: number;
  stats: { totalOrders: number; totalValue: number; received: number; pending: number };
  page: number;
  pageSize: number;
}

interface PurchasesBootstrap {
  orders: PurchaseOrder[];
  intercompany: InterCompanyInvoice[];
  suppliers: Supplier[];
  companies: Company[];
  products: Product[];
  customers: Customer[];
  engineers: { id: string; name: string }[];
  treasuries?: { id: string; name: string; companyId: string | null }[];
}
interface InterForm {
  fromCompanyId: string; toCompanyId: string; customerId: string; engineerId: string; orderType: string; paymentMethod: string;
  internalPaymentMethod: string; paidAmount: string; internalPaidAmount: string; isTaxInvoice: boolean; taxRate: string;
  discount: string; notes: string;
}

const COMPANY_ORDER_TIERS: Record<string, string> = {
  company1: "jumlaMachines",
  company2: "jumlaParts",
  company3: "sectori",
};

const getProductTierPrice = (product: Product | undefined, tier: string) => {
  const tiers = product?.pricingTiers ?? {};
  const tierValue = tiers[tier];
  if (typeof tierValue === "number" && Number.isFinite(tierValue)) return tierValue;
  if (tier === "engineer") return product?.wholesalePrice ?? product?.retailPrice ?? 0;
  return product?.retailPrice ?? product?.wholesalePrice ?? 0;
};

const STATUS_LABELS = (t: TFn): Record<string, string> => ({
  DRAFT: t("ui.draft"),
  CONFIRMED: t("ui.confirmed"),
  RECEIVED: t("ui.received"),
  CANCELLED: t("ui.cancelled_3"),
});

const statusColors: Record<string, string> = {
  DRAFT: "bg-gray-100 text-gray-800",
  CONFIRMED: "bg-blue-100 text-blue-800",
  RECEIVED: "bg-green-100 text-green-800",
  CANCELLED: "bg-red-100 text-red-800",
};

const PAYMENT_METHOD_LABELS = (t: TFn): Record<string, string> => ({
  CASH: t("ui.cash_3"),
  CREDIT: t("ui.credit"),
});

export default function PurchasesPage() {
  const { t, dir, locale } = useI18n();
  const { canAct } = usePermissions();
  const canAddOrder = canAct("purchases", "add");
  const canEditOrder = canAct("purchases", "edit");
  const canDeleteOrder = canAct("purchases", "delete");
  const canEditIntercompany = canAct("sales", "edit");
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const askReason = useReasonConfirm();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [intercompanyInvoices, setIntercompanyInvoices] = useState<InterCompanyInvoice[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  // The window that says what this order will change, before it is saved.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingPurchasePayload = useRef<Record<string, unknown> | null>(null);
  const confirmedPurchasePayload = useRef<Record<string, unknown> | null>(null);
  const submitIdempotencyRef = useRef<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [form, setForm] = useState({ companyId: "", supplierId: "", invoiceNumber: "", notes: "", status: "DRAFT", orderDate: formatEgyptDateISO(new Date()), paymentMethod: "CREDIT", paidAmount: "", discountType: "AMOUNT", discountValue: "", shippingCost: "", shippingTreasuryId: "", paymentTreasuryId: "" });
  const [treasuries, setTreasuries] = useState<{ id: string; name: string; companyId: string | null }[]>([]);
  const [itemRows, setItemRows] = useState<ItemRow[]>(() => [blankItemRow()]);
  /** The stores the receipt can be received into, for the chosen company. */
  const [warehouses, setWarehouses] = useState<{ id: string; name: string; companyId: string; isMain: boolean }[]>([]);
  const [priceHistory, setPriceHistory] = useState<Record<string, PriceHistory>>({});
  const [priceHistoryLoading, setPriceHistoryLoading] = useState<Record<string, boolean>>({});
  // Whether the last-price lookup failed: a dropped request must not read as
  // «no previous price», which is a different fact.
  const [priceHistoryFailed, setPriceHistoryFailed] = useState(false);
  const [page, setPage] = useState(1);
  // The order the whole list is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "createdAt", dir: "desc" });
  const PAGE_SIZE = 25;
  const [total, setTotal] = useState(0);
  const [serverStats, setServerStats] = useState({ totalOrders: 0, totalValue: 0, received: 0, pending: 0 });
  const [icPage, setIcPage] = useState(1);
  const IC_PAGE_SIZE = 25;
  const [tab, setTab] = useState<"external" | "inter">("external");
  const [icSearch, setIcSearch] = useState("");
  const [icCompanyFilter, setIcCompanyFilter] = useState("");
  const [icDateFrom, setIcDateFrom] = useState("");
  const [icDateTo, setIcDateTo] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [engineers, setEngineers] = useState<{ id: string; name: string }[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingOrder, setViewingOrder] = useState<PurchaseOrder | null>(null);
  const [viewingIc, setViewingIc] = useState<InterCompanyInvoice | null>(null);
  const [editingIc, setEditingIc] = useState<string | null>(null);
  const [interForm, setInterForm] = useState<InterForm>({
    fromCompanyId: "", toCompanyId: "", customerId: "", engineerId: "", orderType: "MACHINE_SALE", paymentMethod: "CREDIT",
    internalPaymentMethod: "CREDIT", paidAmount: "", internalPaidAmount: "", isTaxInvoice: false, taxRate: "0",
    discount: "0", notes: "",
  });
  const [interRows, setInterRows] = useState<InterRow[]>(() => [blankInterRow()]);
  const [showIcForm, setShowIcForm] = useState(false);
  const [showProductModal, setShowProductModal] = useState(false);
  const [activeProductRowIdx, setActiveProductRowIdx] = useState<number | null>(null);
  const [isIntercompanyProductAdd, setIsIntercompanyProductAdd] = useState(false);
  const itemRowsRef = useRef<HTMLDivElement | null>(null);
  const pendingRowFocus = useRef<number | null>(null);

  // A supplier's record links here with ?supplier=<id>.
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlSupplierFilter = searchParams.get("supplier") ?? "";

  useEffect(() => {
    if (urlSupplierFilter) setSupplierFilter(urlSupplierFilter);
  }, [urlSupplierFilter]);

  const fetchData = async () => {
    try {
      const { response, data } = await apiFetch<PurchasesBootstrap>(urlSupplierFilter ? `/api/purchases/bootstrap?supplier=${encodeURIComponent(urlSupplierFilter)}` : "/api/purchases/bootstrap", {
        action: "load purchases",
      });
      if (!response.ok) {
        setLoadError(apiErrorMessage(data as { code?: string; error?: string }, t));
        return;
      }
      if (!data) {
        toastError(t("common.connectionError"));
        return;
      }
      // The orders arrive from /api/purchases through loadOrders below.
      setIntercompanyInvoices(Array.isArray(data.intercompany) ? data.intercompany : []);
      setSuppliers(Array.isArray(data.suppliers) ? data.suppliers : []);
      setCompanies(Array.isArray(data.companies) ? data.companies : []);
      setEngineers(Array.isArray(data.engineers) ? data.engineers : []);
      setCustomers(Array.isArray(data.customers) ? data.customers : []);
      setProducts(Array.isArray(data.products) ? data.products : []);
      setTreasuries(Array.isArray(data.treasuries) ? data.treasuries : []);
    } catch {
      setLoadError(t("common.loadFailed"));
      // apiFetch already published the network error; never leak a rejection.
    } finally {
      setLoading(false);
    }
  };

  // The order list is its own request: the bootstrap above fills the pickers
  // once, and this one re-runs whenever a filter or the page changes, so the
  // filtering and the totals happen in the database.
  const loadOrders = useCallback(async () => {
    const query = new URLSearchParams();
    query.set("page", String(page));
    query.set("pageSize", String(PAGE_SIZE));
    if (supplierFilter) query.set("supplier", supplierFilter);
    if (statusFilter) query.set("status", statusFilter);
    if (companyFilter) query.set("company", companyFilter);
    if (dateFrom) query.set("from", dateFrom);
    if (dateTo) query.set("to", dateTo);
    if (search.trim()) query.set("q", search.trim());
    query.set("sort", sort.field);
    query.set("dir", sort.dir);
    const res = await fetch(`/api/purchases?${query.toString()}`, { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json().catch(() => null)) as PurchasesListResponse | null;
    if (!body) return;
    setOrders(Array.isArray(body.orders) ? body.orders : []);
    setTotal(Number(body.total ?? 0));
    if (body.stats) setServerStats(body.stats);
  }, [page, statusFilter, companyFilter, dateFrom, dateTo, search, supplierFilter, sort.field, sort.dir]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  // The table has its own request (loadOrders), and the refresh path only
  // re-ran the pickers' bootstrap: after saving an order the list stayed as it
  // was, and the «تحديث» button did nothing for it either, so the accountant
  // saved twice or reloaded the page. One refresh now re-runs both.
  const refreshPage = useCallback(async () => {
    await Promise.all([fetchData(), loadOrders()]);
  }, [fetchData, loadOrders]);

  const { refresh, refreshing } = useAutoRefresh(
    refreshPage,
    ["purchases", "products", "inventory", "warehouses", "suppliers", "returns"],
    { immediate: true },
  );

  const openCreateOrder = () => {
    setEditingId(null);
    setForm({ companyId: "", supplierId: "", invoiceNumber: "", notes: "", status: "DRAFT", orderDate: formatEgyptDateISO(new Date()), paymentMethod: "CREDIT", paidAmount: "", discountType: "AMOUNT", discountValue: "", shippingCost: "", shippingTreasuryId: "", paymentTreasuryId: "" });
    setItemRows([blankItemRow()]);
    setPriceHistory({});
    setPriceHistoryLoading({});
    setShowForm(true);
  };

  useAutoAddForm(() => openCreateOrder());

  const filtered = orders;
  const hasActiveFilters = statusFilter !== "" || companyFilter !== "" || supplierFilter !== "" || dateFrom !== "" || dateTo !== "" || search !== "";
  const icFiltered = intercompanyInvoices.filter(ic =>
    (!icCompanyFilter || ic.toCompany.id === icCompanyFilter) &&
    inDateRange(ic.invoiceDate || ic.createdAt, icDateFrom, icDateTo) &&
    (matchesQuery(ic.fromCompany?.name, icSearch) ||
      matchesQuery(ic.toCompany?.name, icSearch) ||
      matchesQuery(ic.invoiceNumber, icSearch))
  );
  const icHasActiveFilters = icSearch !== "" || icCompanyFilter !== "" || icDateFrom !== "" || icDateTo !== "";
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered;
  const icTotalPages = Math.max(1, Math.ceil(icFiltered.length / IC_PAGE_SIZE));
  const icSafePage = Math.min(icPage, icTotalPages);
  const icPaged = icFiltered.slice((icSafePage - 1) * IC_PAGE_SIZE, icSafePage * IC_PAGE_SIZE);

  // `total` is net of the supplier discount; shipping is company-paid and kept
  // apart on the record. The dashboard already adds the two, so the list has to
  // as well, or the same order shows a different number on each screen.
  const payableOf = (order: PurchaseOrder) => (Number(order.total) || 0) + (Number(order.shippingCost) || 0);
  const totalValue = serverStats.totalValue;
  const received = serverStats.received;
  const pending = serverStats.pending;
  const stats = {
    totalOrders: serverStats.totalOrders || total,
    totalValue,
    received,
    pending,
    icTotal: intercompanyInvoices.length,
  };

  // Every order that matches the filter, not the page on screen.
  const exportPurchases = async () => {
    const all: PurchaseOrder[] = [];
    for (let p = 1; ; p += 1) {
      const query = new URLSearchParams({ page: String(p), pageSize: "200" });
      if (supplierFilter) query.set("supplier", supplierFilter);
      if (statusFilter) query.set("status", statusFilter);
      if (companyFilter) query.set("company", companyFilter);
      if (dateFrom) query.set("from", dateFrom);
      if (dateTo) query.set("to", dateTo);
      if (search.trim()) query.set("q", search.trim());
      const res = await fetch(`/api/purchases?${query.toString()}`, { cache: "no-store" });
      if (!res.ok) break;
      const body = (await res.json().catch(() => null)) as PurchasesListResponse | null;
      const rows = Array.isArray(body?.orders) ? body.orders : [];
      all.push(...rows);
      if (rows.length === 0 || all.length >= Number(body?.total ?? all.length)) break;
    }
    return {
    headers: [
      t("purchases.orderNumber"),
      t("common.company"),
      t("purchases.supplier"),
      t("common.status"),
      t("purchases.total"),
      t("purchases.itemsCount"),
      t("purchases.paid"),
      t("purchases.remaining"),
      t("common.date"),
    ],
    rows: all.map((order) => [
      order.orderNumber || order.invoiceNumber || displayOrderReference(order.id, "PO"),
      order.company?.name || companies.find((c) => c.id === order.companyId)?.name || "",
      order.supplier.name,
      STATUS_LABELS(t)[order.status] || order.status,
      String(payableOf(order)),
      String(Array.isArray(order.items) ? order.items.length : 0),
      String(Number(order.paidAmount || 0)),
      String(Math.round((payableOf(order) - Number(order.paidAmount || 0)) * 100) / 100),
      formatEgyptDateISO(order.orderDate || order.createdAt),
    ]),
    };
  };

  const addRow = () => {
    pendingRowFocus.current = itemRows.length;
    setItemRows((rows) => appendRow(rows, blankItemRow()));
  };
  const removeRow = (index: number) => setItemRows((rows) => (rows.length > 1 ? removeRowAt(rows, index) : rows));

  // Bring the freshly added line into view and put the cursor on its product
  // picker — with a long invoice the new empty row was easy to miss.
  useEffect(() => {
    const index = pendingRowFocus.current;
    if (index === null) return;
    pendingRowFocus.current = null;
    const rowEl = itemRowsRef.current?.querySelector<HTMLElement>(`[data-purchase-item-row="${index}"]`);
    rowEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    rowEl?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  }, [itemRows.length]);

  // The stores this receipt can land in, for the chosen company. A line that
  // has not picked one follows the company's main store.
  useEffect(() => {
    if (!form.companyId) {
      setWarehouses([]);
      return;
    }
    let cancelled = false;
    fetch("/api/warehouses", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: { id: string; name: string; companyId: string; isMain: boolean; isActive?: boolean }[]) => {
        if (cancelled || !Array.isArray(rows)) return;
        setWarehouses(rows.filter((row) => row.companyId === form.companyId && row.isActive !== false));
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [form.companyId]);

  const mainWarehouseId = warehouses.find((w) => w.isMain)?.id ?? warehouses[0]?.id ?? "";

  const updateRow = (index: number, field: keyof ItemRow, value: string) => {
    const current = itemRows[index];
    if (!current) return;
    const row: ItemRow = { ...current, [field]: value };
    // Picking a product resets the price to that product's card price; the
    // price history below then upgrades it to what was actually paid last time.
    if (field === "productId") {
      const product = products.find((p) => p.id === value);
      const lastPrice = priceHistory[value]?.lastPurchasePrice;
      row.unitPrice =
        typeof lastPrice === "number" && lastPrice > 0
          ? String(lastPrice)
          : product?.purchasePrice != null && product.purchasePrice > 0
            ? String(product.purchasePrice)
            : "";
    }
    setItemRows((rows) => rows.map((line, lineIndex) => (lineIndex === index ? row : line)));
    if (field === "productId" && value) loadPriceHistory([value], form.companyId, true);
  };

  const loadPriceHistory = (productIds: string[], companyId: string, refreshAutoPrice = false) => {
    const missing = productIds.filter((id) => id && !priceHistory[id]);
    if (missing.length === 0) return;
    setPriceHistoryLoading((prev) => {
      const next = { ...prev };
      for (const id of missing) next[id] = true;
      return next;
    });
    void apiFetch<{ prices: Record<string, PriceHistory> }>("/api/products/price-history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, productIds: missing }),
      action: "load purchase price history",
      silent: true,
    })
      .then(({ data }) => {
        if (!data?.prices) return;
        const prices = data.prices as Record<string, PriceHistory>;
        setPriceHistory((prev) => ({ ...prev, ...prices }));
        // Upgrade auto-filled prices to the last real purchase price; keep
        // anything the user typed by hand.
        setItemRows((current) =>
          current.map((row) => {
            if (!row.productId) return row;
            const last = prices[row.productId]?.lastPurchasePrice;
            if (typeof last !== "number" || last <= 0) return row;
            const product = products.find((p) => p.id === row.productId);
            const cardPrice = product?.purchasePrice != null && product.purchasePrice > 0 ? String(product.purchasePrice) : "";
            // Only upgrade a price we filled in ourselves, never a typed one.
            if (row.unitPrice && !(refreshAutoPrice && row.unitPrice === cardPrice)) return row;
            return { ...row, unitPrice: String(last) };
          })
        );
      })
      .catch(() => {
        setPriceHistoryFailed(true);
      })
      .finally(() => {
        setPriceHistoryLoading((prev) => {
          const next = { ...prev };
          for (const id of missing) next[id] = false;
          return next;
        });
      });
  };

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!form.companyId) { toastError(t("purchases.selectCompany")); return; }
    if (!form.supplierId) { toastError(t("purchases.selectSupplier")); return; }
    // Ignore rows the user left completely empty, but refuse to silently drop a
    // half-filled line: save the invoice exactly as it is shown on screen.
    const items: { productId: string; quantity: number; unitPrice: number }[] = [];
    for (let index = 0; index < itemRows.length; index++) {
      const row = itemRows[index];
      if (!row.productId && !row.quantity.trim() && !row.unitPrice.trim()) continue;
      const quantity = Number(row.quantity);
      const unitPrice = parseFloat(row.unitPrice);
      const valid =
        Boolean(row.productId) &&
        Number.isInteger(quantity) &&
        quantity > 0 &&
        row.unitPrice.trim() !== "" &&
        Number.isFinite(unitPrice) &&
        unitPrice >= 0;
      if (!valid) {
        toastError(`${t("purchases.incompleteRow")} ${index + 1}`);
        return;
      }
      // A line that names no warehouse is received into the company's main one.
      items.push({ productId: row.productId, quantity, unitPrice, ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}) });
    }
    if (items.length === 0) { toastError(t("purchases.addItemsFirst")); return; }
    if (invoicePricing.error) { toastError(invoicePricing.error); return; }
    const computedTotal = invoicePricing.netTotal;
    const paidAmountPayload =
      form.paymentMethod === "CASH"
        ? computedTotal
        : (form.paidAmount === "" ? 0 : Number(form.paidAmount));
    setSaving(true);
    let saved = false;
    try {
      // Keep a real time of day: today's date gets the current time, an
      // unchanged date on edit keeps the stored time, and only a different
      // (back-dated) day falls back to midday.
      const original = editingId ? orders.find((o) => o.id === editingId) : undefined;
      const orderDateIso = !form.orderDate
        ? new Date().toISOString()
        : original?.orderDate && formatEgyptDateISO(original.orderDate) === form.orderDate
          ? new Date(original.orderDate).toISOString()
          : form.orderDate === formatEgyptDateISO(new Date())
            ? new Date().toISOString()
            : new Date(`${form.orderDate}T12:00:00.000Z`).toISOString();
      if (!editingId && !submitIdempotencyRef.current) submitIdempotencyRef.current = globalThis.crypto.randomUUID();
      const payload = confirmedPurchasePayload.current ?? { ...form, invoiceNumber: form.invoiceNumber.trim() || undefined, orderDate: orderDateIso, paidAmount: paidAmountPayload, items, discountType: invoicePricing.discountType, discountValue: invoicePricing.discountValue, shippingCost: invoicePricing.shippingCost, shippingTreasuryId: form.shippingTreasuryId || null, paymentTreasuryId: form.paymentTreasuryId || null, ...(editingId ? {} : { clientRequestId: submitIdempotencyRef.current }) };
      // A new order is shown with its effect — the box it pays from and the
      // shelf each line lands on — before it is saved. An edit keeps its path.
      if (!editingId && !confirmedPurchasePayload.current) {
        setSaving(false);
        pendingPurchasePayload.current = payload;
        setImpactPreview(null);
        setImpactError(null);
        setImpactLoading(true);
        try {
          const res = await fetch("/api/purchases/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const previewData = await res.json().catch(() => null);
          if (!res.ok) {
            setImpactError(apiErrorMessage(previewData as { code?: string; error?: string }, t));
            return;
          }
          setImpactPreview(previewData as ImpactPreview);
        } catch {
          setImpactError(t("common.connectionError"));
        } finally {
          setImpactLoading(false);
        }
        return;
      }
      const url = editingId ? `/api/purchases/${editingId}` : "/api/purchases";
      const method = editingId ? "PUT" : "POST";
      // A cash payment or shipping cost that outruns its treasury comes back as
      // 409 with the numbers; it has to reach the screen as a dialog with a
      // required reason, not as a swallowed error.
      const send = (extra: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string } = {}) =>
        apiFetch<PurchaseOrder>(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, ...extra }),
          action: editingId ? "update purchase invoice" : "create purchase invoice",
          timeoutMs: 45_000,
        });
      let { response, data } = await send();
      if (response.status === 409 && isInsufficientFunds(data)) {
        // The save is not running while the question is open: the button used
        // to sit on «جارٍ الحفظ...» behind the dialog, so it looked stuck.
        setSaving(false);
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        setSaving(true);
        ({ response, data } = await send(acceptance));
      }
      if (!response.ok) { toastError(apiErrorMessage(data as { code?: string; error?: string }, t)); return; }
      // Name the invoice the way the list and the printed sheet name it: the
      // office needs the number to find the document it just created.
      toastSuccess(successMessage({
        action: editingId ? "updated" : "saved",
        entity: "فاتورة شراء",
        reference: (data as { orderNumber?: string | null } | null)?.orderNumber ?? null,
        locale,
      }));
      // Non-blocking warnings (e.g. missing chart of accounts, negative treasury): the invoice is already saved.
      const savedWarnings = (data as { warnings?: unknown } | null)?.warnings;
      if (Array.isArray(savedWarnings)) savedWarnings.forEach((w) => { if (typeof w === "string") toastInfo(w); });
      saved = true;
      confirmedPurchasePayload.current = null;
      pendingPurchasePayload.current = null;
      setImpactPreview(null);
      setImpactError(null);
    } catch {
      // apiFetch published the network error; keep the form open for a retry.
    } finally {
      setSaving(false);
      setImpactBusy(false);
      confirmedPurchasePayload.current = null;
    }
    if (!saved) return;
    submitIdempotencyRef.current = null;
    resetOrderForm();
    refresh();
    // The list has its own request, so a save reloads it directly: the page
    // must never depend on the refresh plumbing to show the order just saved.
    void loadOrders();
    notifyDataChanged(["purchases", "products", "inventory", "warehouses", "suppliers"]);
  };

  const resetOrderForm = () => {
    submitIdempotencyRef.current = null;
    setForm({ companyId: "", supplierId: "", invoiceNumber: "", notes: "", status: "DRAFT", orderDate: formatEgyptDateISO(new Date()), paymentMethod: "CREDIT", paidAmount: "", discountType: "AMOUNT", discountValue: "", shippingCost: "", shippingTreasuryId: "", paymentTreasuryId: "" });
    setItemRows([blankItemRow()]);
    setEditingId(null);
    setShowForm(false);
    setPriceHistory({});
    setPriceHistoryLoading({});
  };

  // Live order totals (ERP-style preview before save).
  // A line counts only once it names a product — in the count and in the money.
  const orderTotals = useMemo(() => purchaseOrderTotals(itemRows), [itemRows]);

  // A purchase can only bring in the selected company's products; keep lines
  // that already exist on a legacy order selectable so editing them still works.
  const productOptions = useMemo(() => {
    const selected = new Set(itemRows.map((row) => row.productId).filter(Boolean));
    return products
      .filter((product) => product.companyId === form.companyId || selected.has(product.id))
      .map((product) => ({ value: product.id, label: product.name }));
  }, [products, form.companyId, itemRows]);

  // Discount (from the supplier) and shipping (paid by the company) on top of the items subtotal.
  const invoicePricing = previewPurchaseTotals({ subtotal: orderTotals.grandTotal, discountType: form.discountType, discountValue: form.discountValue, shippingCost: form.shippingCost });


  const livePurchaseTotals = useMemo(() => {
    const total = invoicePricing.netTotal;
    const isCredit = form.paymentMethod !== "CASH";
    const paidInput = isCredit
      ? form.paidAmount === "" ? 0 : parseFloat(form.paidAmount) || 0
      : total;
    const safePaid = Math.max(0, paidInput);
    const remaining = Math.max(0, Math.round((total - safePaid) * 100) / 100);
    const isOverpaid = isCredit && safePaid > total;
    return {
      total,
      paid: safePaid,
      remaining,
      isOverpaid,
      isCredit,
    };
  }, [invoicePricing.netTotal, form.paymentMethod, form.paidAmount]);

  const viewingTotals = useMemo(() => {
    if (!viewingOrder) return previewPurchaseTotals({ subtotal: 0 });
    return previewPurchaseTotals({
      subtotal: (viewingOrder.total ?? 0) + (viewingOrder.discountAmount ?? 0),
      discountType: "AMOUNT",
      discountValue: viewingOrder.discountAmount ?? 0,
      shippingCost: viewingOrder.shippingCost ?? 0,
    });
  }, [viewingOrder]);

  const livePurchaseIcTotals = useMemo(() => {
    const customerSubtotal = interRows.reduce((sum, row) => {
      const q = parseFloat(row.quantity) || 0;
      const p = parseFloat(row.customerPrice) || 0;
      return sum + (q > 0 && p >= 0 ? q * p : 0);
    }, 0);
    const internalSubtotal = interRows.reduce((sum, row) => {
      const q = parseFloat(row.quantity) || 0;
      const p = parseFloat(row.internalPrice) || 0;
      return sum + (q > 0 && p >= 0 ? q * p : 0);
    }, 0);

    const discVal = parseFloat(interForm.discount) || 0;
    const custDiscount = Math.min(discVal, customerSubtotal);
    const custTaxable = Math.max(0, customerSubtotal - custDiscount);
    const safeTaxRate = interForm.isTaxInvoice ? 14 : parseFloat(interForm.taxRate) || 0;
    const custTax = (custTaxable * Math.max(0, safeTaxRate)) / 100;
    const customerTotal = Math.round((custTaxable + custTax) * 100) / 100;
    const internalTotal = Math.round(internalSubtotal * 100) / 100;

    const custIsCredit = interForm.paymentMethod !== "CASH";
    const custPaidInput = custIsCredit
      ? interForm.paidAmount === "" ? 0 : parseFloat(interForm.paidAmount) || 0
      : customerTotal;
    const custPaid = Math.max(0, custPaidInput);
    const custRemaining = Math.max(0, Math.round((customerTotal - custPaid) * 100) / 100);

    const intIsCredit = interForm.internalPaymentMethod !== "CASH";
    const intPaidInput = intIsCredit
      ? interForm.internalPaidAmount === "" ? 0 : parseFloat(interForm.internalPaidAmount) || 0
      : internalTotal;
    const intPaid = Math.max(0, intPaidInput);
    const intRemaining = Math.max(0, Math.round((internalTotal - intPaid) * 100) / 100);

    return {
      customerTotal,
      custPaid,
      custRemaining,
      custIsCredit,
      custOverpaid: custIsCredit && custPaid > customerTotal,
      internalTotal,
      intPaid,
      intRemaining,
      intIsCredit,
      intOverpaid: intIsCredit && intPaid > internalTotal,
    };
  }, [interRows, interForm.discount, interForm.isTaxInvoice, interForm.taxRate, interForm.paymentMethod, interForm.paidAmount, interForm.internalPaymentMethod, interForm.internalPaidAmount]);

  const editingReceived = editingId ? orders.find((o) => o.id === editingId)?.status === "RECEIVED" : false;
  const editingLegacyPayment = editingId
    ? orders.some((o) => o.id === editingId && (o.paidAmount ?? 0) > 0 && !o.paymentTreasuryId)
    : false;

  const openEditOrder = (order: PurchaseOrder) => {
    setEditingId(order.id);
    const pm = (order.paymentMethod as string) || "CASH";
    setForm({
      companyId: order.companyId,
      supplierId: order.supplierId,
      invoiceNumber: order.invoiceNumber || "",
      notes: order.notes || "",
      status: order.status,
      orderDate: formatEgyptDateISO(order.orderDate || order.createdAt),
      paymentMethod: pm,
      paidAmount: pm === "CASH" ? "" : String(order.paidAmount ?? ""),
      discountType: order.discountType || "AMOUNT",
      discountValue: order.discountValue ? String(order.discountValue) : "",
      shippingCost: order.shippingCost ? String(order.shippingCost) : "",
      shippingTreasuryId: order.shippingTreasuryId || "",
      paymentTreasuryId: order.paymentTreasuryId || "",
    });
    setItemRows(
      order.items.length > 0
        ? order.items.map((it) => ({ rowId: nextRowId(), productId: it.productId, quantity: String(it.quantity), unitPrice: String(it.unitPrice), warehouseId: (it as { warehouseId?: string | null }).warehouseId ?? "" }))
        : [blankItemRow()]
    );
    setShowForm(true);
    loadPriceHistory(
      order.items.map((it) => it.productId),
      order.companyId
    );
  };

  const updateInterRow = (index: number, field: keyof InterRow, value: string) => {
    setInterRows((rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)));
  };

  const openEditIc = (ic: InterCompanyInvoice) => {
    if (!ic.salesOrderId) { toastError(t("ui.thisInvoiceCannotBeEdited")); return; }
    setEditingIc(ic.id);
    const toCompanyId = ic.toCompany?.id || ic.fromCompany?.id || "";
    const tier = COMPANY_ORDER_TIERS[toCompanyId] || "sectori";
    setInterForm({
      fromCompanyId: ic.fromCompany?.id || "",
      toCompanyId: ic.toCompany?.id || "",
      customerId: ic.customer?.id || "",
      engineerId: ic.engineer?.id || "",
      orderType: ic.orderType || "MACHINE_SALE",
      paymentMethod: ic.paymentMethod || "CREDIT",
      internalPaymentMethod: ic.internalPaymentMethod === "CASH" ? "CASH" : "CREDIT",
      paidAmount: String(ic.paidAmount ?? 0),
      internalPaidAmount: String(ic.internalPaidAmount ?? 0),
      isTaxInvoice: (ic.taxRate ?? 0) > 0,
      taxRate: String(ic.taxRate ?? 0),
      discount: String(ic.discount ?? 0),
      notes: ic.notes || "",
    });
    setInterRows(
      ic.items.length > 0
        ? ic.items.map((it) => {
            const product = products.find((p) => p.id === it.productId);
            const internalPrice = product ? getProductTierPrice(product, tier) : 0;
            return {
              rowId: nextRowId(),
              productId: it.productId,
              quantity: String(it.quantity),
              internalPrice: String(internalPrice),
              customerPrice: String(it.unitPrice),
              costPrice: String(product?.purchasePrice || ""),
            };
          })
        : [blankInterRow()]
    );
    setShowIcForm(true);
  };

  const handleInterSave = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!editingIc) return;
    const items = interRows
      .filter((r) => r.productId && r.quantity && r.customerPrice)
      .map((r) => ({
        productId: r.productId,
        quantity: parseInt(r.quantity),
        internalPrice: parseFloat(r.internalPrice) || 0,
        customerPrice: parseFloat(r.customerPrice) || 0,
        costPrice: parseFloat(r.costPrice) || 0,
      }));
    if (items.length === 0) return;
    setSaving(true);
    let saved = false;
    try {
      const { response, data } = await apiFetch(`/api/sales/intercompany/${editingIc}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...interForm, discountType: "FIXED", items }),
        action: "update intercompany invoice",
        timeoutMs: 45_000,
      });
      if (!response.ok) { toastError(apiErrorMessage(data as { code?: string; error?: string }, t)); return; }
      toastSuccess(successMessage({ action: "updated", entity: "فاتورة شراء", locale }));
      saved = true;
    } catch {
      // network error already reported
    } finally {
      setSaving(false);
    }
    if (!saved) return;
    refresh();
    // The list has its own request, so a save reloads it directly: the page
    // must never depend on the refresh plumbing to show the order just saved.
    void loadOrders();
    notifyDataChanged(["purchases", "products", "inventory", "warehouses", "suppliers"]);
    setEditingIc(null);
    setShowIcForm(false);
    setPriceHistory({});
    setPriceHistoryLoading({});
  };


  const [deleteTarget, setDeleteTarget] = useState<PurchaseOrder | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDelete = (id: string) => {
    setDeleteTarget(orders.find((o) => o.id === id) ?? null);
  };

  const deleteOrder = async (reason: string) => {
    const target = deleteTarget;
    if (!target) return;
    const id = target.id;
    const orderRef = target.orderNumber || `PO-${target.id.slice(0, 8).toUpperCase()}`;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const { response, data } = await apiFetch(`/api/purchases/${id}`, {
        method: "DELETE",
        action: "delete purchase invoice",
        timeoutMs: 45_000,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!response.ok) {
        setDeleteError(apiErrorMessage(data as { code?: string; error?: string }, t));
        setDeleteBusy(false);
        return;
      }
    } catch {
      // A delete that got no answer used to leave the screen exactly as it was,
      // with no word: the accountant thought it worked and it had not.
      setDeleteError(noAnswerMessage(t("ui.deletePurchaseOrderP1", { p1: orderRef }), t));
      setDeleteBusy(false);
      return;
    }
    setDeleteTarget(null);
    setDeleteBusy(false);
    setPriceHistory({});
    setPriceHistoryLoading({});
    refresh();
    // The list has its own request, so a save reloads it directly: the page
    // must never depend on the refresh plumbing to show the order just saved.
    void loadOrders();
    notifyDataChanged(["purchases", "products", "inventory", "warehouses", "suppliers"]);
    // The same reference the confirm dialog showed, not a bare «تم حذف».
    toastSuccess(successMessage({ action: "deleted", entity: "فاتورة شراء", reference: orderRef, locale }));
  };

  const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${SECTION_THEME.suppliers.border} ${SECTION_THEME.suppliers.surface}`}>
        <div>
          <div className="flex items-center gap-2">
            <SectionIcon section="suppliers" size="sm" />
            <p className="text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">ERP</p>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("purchases.title")}</h1>
          <p className="mt-1 text-xs text-slate-500">
            {t("ui.purchaseOrderNumbersAreGenerated")}
          </p>
        </div>
        {canAddOrder && (
          <button onClick={openCreateOrder} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"><Plus size={16} />{t("purchases.addOrder")}</button>
        )}
      </div>

      <StatsCards
        section="suppliers"
        columns={4}
        stats={[
          { label: t("purchases.stats.totalOrders"), value: formatNumberAr(stats.totalOrders), icon: <ShoppingCart size={18} />, tone: "sky" },
          { label: t("purchases.stats.totalValue"), value: t("ui.p1Egp", { p1: formatNumberAr(stats.totalValue) }), icon: <Wallet size={18} />, tone: "purple" },
          { label: t("purchases.stats.received"), value: formatNumberAr(stats.received), icon: <Truck size={18} />, tone: "green" },
          { label: t("purchases.stats.pending"), value: formatNumberAr(stats.pending), icon: <ShoppingCart size={18} />, tone: "amber" },
        ]}
      />

      {urlSupplierFilter && (
        <div className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{t("ui.showingOneSupplierSPurchase")}</span>
          <button onClick={() => router.replace("/purchases")} className="self-start text-xs font-semibold text-sky-700 underline">
            {t("ui.showAllPurchases")}
          </button>
        </div>
      )}

      <FormModal open={showForm} onClose={resetOrderForm} title={editingId ? t("ui.editPurchaseInvoice") : t("purchases.addOrder")} wide>
        <form noValidate onSubmit={handleCreate} className="space-y-5">
          <div className="flex items-center justify-between rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-purple-700">
            <span className="text-sm font-bold">{editingId ? t("ui.editPurchaseInvoice") : t("purchases.addOrder")}</span>
            <span className="text-xs opacity-80">{editingId ? t("ui.edit") : t("ui.addNew")}</span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="selectCompany" className="block text-sm font-medium text-slate-700">{t("companies.selectCompany")}</label>
              <select id="selectCompany" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} className={inputClass} required>
                <option value="">{t("companies.selectCompany")}</option>
                {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
            </div>
            <SelectWithAdd
              label={t("purchases.selectSupplier")}
              value={form.supplierId}
              onChange={(v) => setForm({ ...form, supplierId: v })}
              options={suppliers
                .filter((s) => !form.companyId || !s.companyId || s.companyId === form.companyId)
                .map((s) => ({ value: s.id, label: s.name }))}
              placeholder={t("purchases.selectSupplier")}
              required
              quickAddTitle={t("ui.addANewSupplier")}
              quickAddFields={[
                { key: "companyId", label: t("ui.company_3"), type: "select", required: true, options: companies.map((c) => ({ value: c.id, label: c.name })) },
                { key: "name", label: t("ui.supplierName"), required: true },
                { key: "contactName", label: t("ui.contactName") },
                { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx" },
                { key: "email", label: t("ui.email"), type: "email" },
                { key: "address", label: t("ui.address") },
              ]}
              quickAddDefaults={{ companyId: form.companyId }}
              quickAddEndpoint="/api/suppliers"
              onQuickAddSuccess={(item) => {
                setSuppliers((prev) => [...prev, item]);
                setForm((f) => ({ ...f, supplierId: item.id }));
              }}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="supplierStatementInvoiceNumber" className="block text-sm font-medium text-slate-700">{t("ui.supplierStatementInvoiceNumber")}</label>
              <input id="supplierStatementInvoiceNumber" type="text" value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} className={inputClass} placeholder={t("ui.optionalHelpsPreventDuplicates")} maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="orderDate" className="block text-sm font-medium text-slate-700">{t("purchases.orderDate")}</label>
              <DateField id="orderDate" value={form.orderDate} onChange={(iso) => setForm({ ...form, orderDate: iso })} className={inputClass} required />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="orderStatus" className="block text-sm font-medium text-slate-700">{t("purchases.orderStatus")}</label>
              <select id="orderStatus" value={form.status || "RECEIVED"} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
                {Object.entries(STATUS_LABELS(t)).map(([value, label]) => (<option key={value} value={value}>{label}</option>))}
              </select>
              {form.status === "RECEIVED" ? (
                <p className="text-xs text-green-700">{t("purchases.receivedStockHint")}</p>
              ) : (
                <p className="text-xs text-amber-700">{t("purchases.notReceivedStockHint")}</p>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-slate-50 p-4">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-700">{t("purchases.items")}</h3>
              <button type="button" onClick={addRow} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800"><Plus size={16} />{t("purchases.addRow")}</button>
            </div>
            {editingReceived && (
              <p className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-700">{t("purchases.receivedEditHint")}</p>
            )}
            {!form.companyId && (
              <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">{t("purchases.selectCompanyFirst")}</p>
            )}
            <div ref={itemRowsRef} className="space-y-3">
              {itemRows.map((row, idx) => {
                const ph = row.productId ? priceHistory[row.productId] : undefined;
                const phLoading = row.productId ? Boolean(priceHistoryLoading[row.productId]) : false;
                const lastPurchase = ph?.lastPurchasePrice != null ? formatNumberAr(ph.lastPurchasePrice) : null;
                const qty = parseInt(row.quantity);
                const price = parseFloat(row.unitPrice);
                const lineTotal = Number.isFinite(qty) && Number.isFinite(price) && qty > 0 && price >= 0 ? qty * price : 0;
                return (
                  <div key={row.rowId} data-purchase-item-row={idx} className="rounded-lg border border-gray-200 bg-white p-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_140px_110px_140px_140px_auto]">
                      <div>
                        <SelectWithAdd
                          label={t("sales.product")}
                          value={row.productId}
                          onChange={(v) => updateRow(idx, "productId", v)}
                          options={productOptions}
                          placeholder={form.companyId ? t("purchases.selectProduct") : t("purchases.selectCompanyFirstShort")}
                          onCustomAdd={() => {
                            if (!form.companyId) { toastError(t("purchases.selectCompany")); return; }
                            setActiveProductRowIdx(idx);
                            setIsIntercompanyProductAdd(false);
                            setShowProductModal(true);
                          }}
                          quickAddTitle={t("ui.addANewProduct")}
                          quickAddFields={[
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
                            { key: "wholesalePrice", label: t("ui.wholesalePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                            { key: "retailPrice", label: t("ui.retailPrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                          ]}
                          quickAddDefaults={{
                            companyId: form.companyId,
                            productType: "SPARE_PART",
                          }}
                          quickAddEndpoint="/api/products"
                          notifyEntities={["products", "inventory"]}
                          onQuickAddSuccess={(item) => {
                            setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                            const purchasePriceNum = item.purchasePrice != null ? Number(item.purchasePrice) : null;
                            setItemRows((rows) =>
                              rows.map((line, lineIndex) =>
                                lineIndex === idx
                                  ? {
                                      ...line,
                                      productId: item.id,
                                      unitPrice:
                                        purchasePriceNum != null && !Number.isNaN(purchasePriceNum) && purchasePriceNum > 0
                                          ? String(purchasePriceNum)
                                          : line.unitPrice,
                                    }
                                  : line,
                              ),
                            );
                            if (item.id) loadPriceHistory([item.id], form.companyId);
                            toastSuccess(t("ui.theProductWasAddedAnd"));
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="warehouse" className="mb-1.5 block text-sm font-medium text-slate-700">{t("ui.warehouse")}</label>
                        <select id="warehouse"
                          aria-label={t("ui.warehouse")}
                          value={row.warehouseId || mainWarehouseId}
                          onChange={(e) => updateRow(idx, "warehouseId", e.target.value)}
                          disabled={!form.companyId || warehouses.length === 0}
                          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 disabled:text-slate-400"
                        >
                          {warehouses.length === 0 && <option value="">{t("ui.chooseTheCompanyFirst")}</option>}
                          {warehouses.map((warehouse) => (
                            <option key={warehouse.id} value={warehouse.id}>
                              {warehouse.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="quantity" className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.quantity")}</label>
                        <input id="quantity" type="number" placeholder={t("purchases.quantity")} value={row.quantity} onChange={(e) => updateRow(idx, "quantity", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-400" min="1" />
                      </div>
                      <div>
                        <label htmlFor="unitPrice" className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.unitPrice")}</label>
                        <input id="unitPrice" type="number" placeholder={t("purchases.unitPrice")} value={row.unitPrice} onChange={(e) => updateRow(idx, "unitPrice", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-400" min="0" step="0.01" />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.lineTotal")}</label>
                        <p className="rounded-lg bg-slate-100 px-3 py-2.5 text-sm font-bold text-slate-800">{lineTotal > 0 ? t("ui.p1Egp", { p1: formatNumberAr(lineTotal) }) : "—"}</p>
                      </div>
                      {itemRows.length > 1 && <button type="button" onClick={() => removeRow(idx)} className="mt-7 inline-flex h-11 w-11 items-center justify-center self-start rounded-lg border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100">×</button>}
                    </div>
                    {row.productId && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-blue-50/60 px-3 py-2">
                        <span className="text-sm text-slate-700"><span className="font-semibold">{t("sales.unitPrice")}:</span> {row.unitPrice ? formatNumberAr(Number(row.unitPrice)) : "—"}</span>
                        {phLoading && (
                          <span className="text-sm text-slate-400">{t("ui.loadingTheLastPurchasePrice")}</span>
                        )}
                        {!phLoading && ph && lastPurchase && (
                          <span className="text-sm font-semibold text-blue-700">{t("ui.lastPurchaseP1", { p1: lastPurchase })}</span>
                        )}
                        {!phLoading && ph && !lastPurchase && (
                          <span className="text-sm text-slate-400">{t("ui.thisProductHasNoPurchase")}</span>
                        )}
                        {!phLoading && !ph && priceHistoryFailed && (
                          <span className="text-sm font-medium text-rose-600">{t("ui.couldNotLoadTheLastPrice")}</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3">
              <span className="text-sm font-medium text-sky-700">{t("purchases.itemsCount")}: {orderTotals.itemsCount}</span>
              <span className="text-base font-bold text-sky-800">{t("ui.p1P2Egp_4", { p1: t("purchases.grandTotal"), p2: formatNumberAr(orderTotals.grandTotal) })}</span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-slate-700">{t("ui.discountOnTheInvoiceFrom")}</label>
                  <div className="inline-flex overflow-hidden rounded-lg border border-amber-300 text-xs font-semibold">
                    {(["AMOUNT", "PERCENT"] as const).map((type) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, discountType: type }))}
                        className={`px-3 py-1 ${form.discountType === type ? "bg-amber-500 text-white" : "bg-white text-amber-800"}`}
                      >
                        {type === "AMOUNT" ? t("ui.amount_2") : t("ui.percentage_2")}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={form.discountType === "PERCENT" ? t("ui.discountPercentage") : t("ui.discountValue")}
                  value={form.discountValue}
                  onChange={(e) => setForm((f) => ({ ...f, discountValue: e.target.value }))}
                  className={inputClass}
                />
                <p className="text-xs text-amber-800">{t("ui.itLowersTheInvoiceTotal")}</p>
                {invoicePricing.discountAmount > 0 && (
                  <p className="text-xs font-bold text-amber-900">{t("ui.discountValueP1Egp", { p1: formatNumberAr(invoicePricing.discountAmount) })}</p>
                )}
              </div>
              <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
                <label htmlFor="transportCostsPaidByThe" className="block text-sm font-medium text-slate-700">{t("ui.transportCostsPaidByThe")}</label>
                <input id="transportCostsPaidByThe"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={t("ui.oneAmountForTheWhole")}
                  value={form.shippingCost}
                  onChange={(e) => setForm((f) => ({ ...f, shippingCost: e.target.value }))}
                  className={inputClass}
                />
                {invoicePricing.shippingCost > 0 && treasuries.length > 0 && (
                  <SearchableSelect
                    value={form.shippingTreasuryId}
                    onChange={(v) => setForm((f) => ({ ...f, shippingTreasuryId: v }))}
                    options={treasuries
                      .filter((tr) => !form.companyId || tr.companyId === null || tr.companyId === form.companyId)
                      .map((tr) => ({ value: tr.id, label: tr.name }))}
                    placeholder={t("ui.theTreasuryYouPayFrom")}
                  />
                )}
                <p className="text-xs text-indigo-800">{t("ui.itIsAddedToThe")}</p>
              </div>
            </div>
            {invoicePricing.error && <p className="mt-2 text-xs font-medium text-red-600">{invoicePricing.error}</p>}
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm sm:grid-cols-4 lg:grid-cols-7">
              <div><span className="block text-xs text-slate-500">{t("ui.totalOfTheLines")}</span><b>{formatNumberAr(invoicePricing.subtotal)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.discount")}</span><b className="text-amber-700">- {formatNumberAr(invoicePricing.discountAmount)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.invoiceNetToTheSupplier")}</span><b>{formatNumberAr(invoicePricing.netTotal)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.transportCosts")}</span><b>{formatNumberAr(invoicePricing.shippingCost)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.totalCost")}</span><b className="text-indigo-700">{formatNumberAr(invoicePricing.totalCost)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.paidToTheSupplier")}</span><b className="text-emerald-700">{formatNumberAr(livePurchaseTotals.paid)}</b></div>
              <div><span className="block text-xs text-slate-500">{t("ui.remainingToTheSupplier")}</span><b className="text-purple-800">{formatNumberAr(livePurchaseTotals.remaining)}</b></div>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <Wallet size={16} className="text-purple-600" />
                {t("ui.paymentAndPaymentTermsFor")}
              </h3>
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                form.paymentMethod === "CASH" ? "bg-emerald-100 text-emerald-800" : "bg-purple-100 text-purple-900"
              }`}>
                {form.paymentMethod === "CASH" ? t("ui.cashImmediatePayment") : t("ui.creditOnAccount")}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="paymentMethod" className="block text-sm font-medium text-slate-700">{t("ui.paymentMethod")} <span className="text-red-500">*</span></label>
                <select id="paymentMethod"
                  value={form.paymentMethod}
                  onChange={(e) => {
                    const pm = e.target.value;
                    setForm((f) => ({ ...f, paymentMethod: pm, paidAmount: pm === "CASH" ? "" : f.paidAmount }));
                  }}
                  className={inputClass}
                  required
                >
                  <option value="CASH">{t("ui.cashPaidInFullNow")}</option>
                  <option value="CREDIT">{t("ui.creditOnAccount")}</option>
                </select>
              </div>

              {form.paymentMethod === "CASH" ? (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-700">{t("ui.theAmountPaidToThe")}</label>
                  <div className="flex items-center justify-between rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-800">
                    <span>{t("ui.paidFullyInCash")}</span>
                    <span>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseTotals.total) })}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-slate-700">
                      {t("ui.amountPaidOfTheCredit_2")} <span className="text-xs text-slate-400 font-normal">{t("ui.ifAny")}</span>
                    </label>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, paidAmount: "0" }))}
                        className="text-[11px] font-medium text-purple-700 hover:underline"
                      >
                        {t("ui.withNoDownPayment0")}
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, paidAmount: String(livePurchaseTotals.total) }))}
                        className="text-[11px] font-medium text-emerald-700 hover:underline"
                      >
                        {t("ui.paidInFull")}
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={t("ui.0FullyOnCreditWith")}
                    value={form.paidAmount}
                    onChange={(e) => setForm((f) => ({ ...f, paidAmount: e.target.value }))}
                    className={`${inputClass} ${
                      livePurchaseTotals.isOverpaid ? "border-red-400 bg-red-50 text-red-900" : ""
                    }`}
                  />
                  {livePurchaseTotals.isOverpaid && (
                    <p className="text-xs font-medium text-red-600">
                      {t("ui.warningTheAmountPaidP1_2", { p1: formatNumberAr(livePurchaseTotals.paid), p2: formatNumberAr(livePurchaseTotals.total) })}
                    </p>
                  )}
                </div>
              )}
            </div>

            {livePurchaseTotals.paid > 0 && treasuries.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">{t("ui.theTreasuryThePaymentTo")}</label>
                <SearchableSelect
                  value={form.paymentTreasuryId}
                  onChange={(v) => setForm((f) => ({ ...f, paymentTreasuryId: v }))}
                  options={treasuries
                    .filter((tr) => !form.companyId || tr.companyId === null || tr.companyId === form.companyId)
                    .map((tr) => ({ value: tr.id, label: tr.name }))}
                  placeholder={t("ui.theDefaultTreasuryIfLeft")}
                />
                <p className="text-xs text-slate-500">
                  {editingLegacyPayment
                    ? t("ui.thisIsAnOldPayment")
                    : t("ui.thePaymentIsRecordedAs")}
                </p>
              </div>
            )}

            {form.paymentMethod !== "CASH" && (
              <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3.5 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center sm:text-start">
                  <div className="rounded-lg bg-white/80 p-2.5 border border-purple-200">
                    <span className="text-xs text-slate-500 block">{t("ui.purchaseOrderTotal")}</span>
                    <span className="text-sm font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseTotals.total) })}</span>
                  </div>
                  <div className="rounded-lg bg-white/80 p-2.5 border border-purple-200">
                    <span className="text-xs text-slate-500 block">{t("ui.paidUpFrontToThe")}</span>
                    <span className="text-sm font-bold text-emerald-700">{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseTotals.paid) })}</span>
                  </div>
                  <div className="rounded-lg bg-purple-100 p-2.5 border border-purple-300">
                    <span className="text-xs text-purple-800 font-medium block">{t("ui.remainingToTheSupplierBefore")}</span>
                    <span className="text-base font-extrabold text-purple-950">{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseTotals.remaining) })}</span>
                  </div>
                </div>
                <p className="mt-2 text-xs text-purple-800 leading-relaxed">
                  {t("ui.theRemainingAmount_2")}<strong>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseTotals.remaining) })}</strong>{t("ui.willBeEnteredInThe")}
                </p>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="notes" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
            <textarea id="notes" placeholder={t("common.notes")} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} rows={2} />
          </div>
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      {loading ? (
        <div role="tablist" aria-busy="true" className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
          {[0, 1].map((i) => <span key={i} className="h-10 flex-1 animate-pulse rounded-xl bg-slate-100" />)}
          <span className="sr-only">{t("common.loading")}</span>
        </div>
      ) : (
        <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm" role="tablist">
        {([{ id: "external", label: t("purchases.tabExternal") }, { id: "inter", label: t("purchases.tabIntercompany") }] as const).map((tb) => (
          <button
            key={tb.id}
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${tab === tb.id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {tb.label}
          </button>
        ))}
        </div>
      )}

      {tab === "external" ? (
      <>
      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput value={search} onChange={setSearch} placeholder={t("purchases.searchPlaceholder")} />
            {/* A filtered list has to say how much it found. */}
            <span className="mt-1 block text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: total })}</span>
          </div>
          <FilterSelect value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }} options={Object.entries(STATUS_LABELS(t)).map(([value, label]) => ({ value, label }))} allLabel={`${t("common.status")} — ${t("common.all")}`} className="md:w-40" />
          <FilterSelect value={supplierFilter} onChange={(v) => { setSupplierFilter(v); setPage(1); }} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} allLabel={`${t("purchases.supplier")} — ${t("common.all")}`} className="md:w-44" />
          <DateRangeFilter from={dateFrom} to={dateTo} onFromChange={(v) => { setDateFrom(v); setPage(1); }} onToChange={(v) => { setDateTo(v); setPage(1); }} />
          {hasActiveFilters && (
            <button onClick={() => { setSearch(""); setStatusFilter(""); setCompanyFilter(""); setSupplierFilter(""); setDateFrom(""); setDateTo(""); setPage(1); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="purchases" title={t("purchases.title")} filename="purchases" getRows={exportPurchases} />
            <ExportButton filename="purchase-orders" columnTypes={["text", "text", "text", "text", "number", "number", "number", "number", "date"]} getExport={exportPurchases} disabled={total === 0} />
          </div>
        </div>
        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={8} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
       ) : orders.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        )
        : filtered.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        )
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="bg-gray-50">
                <tr>
                  <SortableTh label={t("purchases.orderNumber")} field="orderNumber" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "orderNumber", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.supplier")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.payment_2")}</th>
                  <SortableTh label={t("purchases.total")} field="total" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "total", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("common.date")} field="orderDate" current={sort} dateFields={["orderDate"]} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "orderDate", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                {paged.map((order) => (
                  <tr key={order.id} className="hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium"><span dir="ltr">{order.orderNumber || order.invoiceNumber || displayOrderReference(order.id, "PO")}</span></td>
                    <td className="px-4 py-3 text-sm">{order.company?.name || companies.find(c => c.id === order.companyId)?.name || "—"}</td>
                    <td className="px-4 py-3 text-sm">{order.supplier?.name || "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${statusColors[order.status] || ""}`}>
                        {STATUS_LABELS(t)[order.status] || order.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm">
                      {(() => {
                        const pm = order.paymentMethod || "CREDIT";
                        const paid = Number(order.paidAmount ?? (pm === "CASH" ? order.total : 0));
                        const due = Math.max(0, (order.total || 0) - paid);
                        const isCashSettled = pm === "CASH" || due <= 0;
                        return (
                          <div className="space-y-0.5">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${isCashSettled ? "bg-emerald-100 text-emerald-700" : "bg-purple-100 text-purple-900"}`}>
                              {PAYMENT_METHOD_LABELS(t)[pm] || (pm === "CASH" ? t("ui.cash_3") : t("ui.credit"))}
                              {isCashSettled ? t("ui.paid_5") : ""}
                            </span>
                            {!isCashSettled && (
                              <div className="text-[11px] font-medium text-purple-800">
                                <span>{t("ui.remainingP1Egp", { p1: formatNumberAr(due) })}</span>
                                {paid > 0 && <span className="text-gray-400 block text-[10px]">{t("ui.paidP1Egp", { p1: formatNumberAr(paid) })}</span>}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium">
                      {t("ui.p1Egp_2", { p1: formatNumberAr(payableOf(order)) })}
                      {Number(order.shippingCost) > 0 && (
                        <span className="ms-1 text-xs font-normal text-gray-400">({t("purchases.shipping")} {formatNumberAr(Number(order.shippingCost))})</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm"><DateTimeCell value={order.orderDate || order.createdAt} /></td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <RowAction label={t("common.view")} icon={<Eye size={14} />} onClick={() => setViewingOrder(order)} tone="primary" />
                        {canEditOrder && (
                          <RowAction label={t("common.edit")} icon={<Pencil size={14} />} onClick={() => openEditOrder(order)} tone="primary" />
                        )}
                        <PrintMenu type="purchase" id={order.id} />
                        {canEditOrder && order.status !== "RECEIVED" && order.status !== "CANCELLED" && (
                          <button
                            onClick={async () => {
                              // Receiving moves stock and the supplier's payable,
                              // so it asks first and shows whatever the server
                              // refuses (its own status guard decides).
                              const ok = await confirmAction({
                                title: t("ui.receiveThePurchaseOrder"),
                                message: t("ui.confirmReceivingPurchaseOrderP1", { p1: order.orderNumber || order.invoiceNumber || order.id }),
                                confirmLabel: t("ui.received"),
                              });
                              if (!ok) return;
                              const res = await fetch(`/api/purchases/${order.id}`, {
                                method: "PUT",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ status: "RECEIVED" }),
                              });
                              if (!res.ok) {
                                const d = await res.json().catch(() => null);
                                toastError(apiErrorMessage(d, t));
                                return;
                              }
                              await fetchData();
                              notifyDataChanged(["purchases", "suppliers", "inventory", "treasury", "products"]);
                              toastSuccess(t("ui.thePurchaseOrderWasReceived"));
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-2 text-xs font-medium text-green-700 transition hover:bg-green-100"
                            title={t("ui.receiveTheItems")}
                          >
                            <PackageCheck size={14} />
                            {t("ui.receipt")}
                          </button>
                        )}
                        {canEditOrder && order.status === "DRAFT" && (
                          <button
                            onClick={async () => {
                              const ok = await confirmAction({
                                title: t("ui.cancelADraftPurchaseOrder"),
                                message: t("ui.doYouWantToCancel", { p1: order.orderNumber || order.invoiceNumber || order.id }),
                                confirmLabel: t("ui.cancelTheOrder"),
                              });
                              if (!ok) return;
                              const res = await fetch(`/api/purchases/${order.id}`, {
                                method: "PUT",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ status: "CANCELLED" }),
                              });
                              if (!res.ok) {
                                const d = await res.json().catch(() => null);
                                toastError(apiErrorMessage(d, t));
                                return;
                              }
                              await fetchData();
                              notifyDataChanged(["purchases", "suppliers"]);
                              toastSuccess(t("ui.theDraftPurchaseOrderWas"));
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                            title={t("ui.cancelTheDraft")}
                          >
                            {t("ui.cancel")}
                          </button>
                        )}
                        {canDeleteOrder && (
                          <RowAction label={t("common.delete")} icon={<Trash2 size={14} />} onClick={() => handleDelete(order.id)} tone="danger" />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
      </div>
      </>
      ) : (
      <>
      <CompanyTabs
        companies={companies}
        value={icCompanyFilter}
        onChange={(v) => { setIcCompanyFilter(v); setIcPage(1); }}
        loading={loading}
      />
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none"><SearchInput value={icSearch} onChange={setIcSearch} placeholder={t("purchases.searchPlaceholder")} /></div>
          <DateRangeFilter from={icDateFrom} to={icDateTo} onFromChange={(v) => { setIcDateFrom(v); setIcPage(1); }} onToChange={(v) => { setIcDateTo(v); setIcPage(1); }} />
          {icHasActiveFilters && (
            <button onClick={() => { setIcSearch(""); setIcCompanyFilter(""); setIcDateFrom(""); setIcDateTo(""); setIcPage(1); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
        </div>
        <div className="flex items-center justify-between border-b border-slate-200 p-4">
          <h2 className="text-base font-semibold text-slate-900">{t("purchases.intercompanyTitle")}</h2>
          <span className="text-xs text-slate-400">{t("purchases.intercompanyHint")}</span>
        </div>
        {icFiltered.length === 0 ? (
          <div className="flex min-h-[100px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.orderNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.sellerCompany")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.buyerCompany")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.items")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("purchases.total")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.paymentMethod")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {icPaged.map((ic) => (
                  <tr key={ic.id} className="hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium"><span dir="ltr">{ic.invoiceNumber}</span></td>
                    <td className="px-4 py-3 text-sm">{ic.fromCompany?.name || "—"}</td>
                    <td className="px-4 py-3 text-sm">{ic.toCompany?.name || "—"}</td>
                    <td className="max-w-[220px] truncate px-4 py-3 text-sm">{ic.items && ic.items.length ? ic.items.map((x) => x.product?.name).join(t("ui.listSeparator")) : "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium">{t("ui.p1Egp_2", { p1: formatNumberAr(ic.total) })}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm">
                      {ic.internalPaymentMethod === "CASH" ? (
                        <span className="inline-flex whitespace-nowrap rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{t("sales.cash")}</span>
                      ) : (
                        <span className="inline-flex whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700">{t("sales.credit")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm"><DateTimeCell value={ic.invoiceDate || ic.createdAt} /></td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <RowAction label={t("common.view")} icon={<Eye size={14} />} onClick={() => setViewingIc(ic)} tone="primary" />
                        {canEditIntercompany && (
                          <RowAction label={t("common.edit")} icon={<Pencil size={14} />} onClick={() => openEditIc(ic)} tone="primary" />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {icFiltered.length > 0 && (
          <Pagination currentPage={icSafePage} totalPages={icTotalPages} onPageChange={setIcPage} totalItems={icFiltered.length} pageSize={IC_PAGE_SIZE} />
        )}
      </div>
      </>
      )}

      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("common.delete")}
        subject={
          deleteTarget
            ? `${deleteTarget.orderNumber || `PO-${deleteTarget.id.slice(0, 8).toUpperCase()}`} · ${formatNumberAr(Number(deleteTarget.total ?? 0))} ج.م${
                deleteTarget.supplier?.name ? ` · ${deleteTarget.supplier.name}` : ""
              }`
            : undefined
        }
        consequences={
          deleteTarget
            ? [
                t("ui.thePurchaseInvoiceIsDeleted"),
                ...deleteTarget.items.map((line) =>
                  t("ui.theStockItMovedIsPutBack", {
                    p1: line.product?.name ?? "—",
                    p2: formatNumberAr(Number(line.quantity ?? 0)),
                  }),
                ),
                // A cash purchase left the box at once even though paidAmount
                // stays zero: the dialog must say the money comes back.
                (() => {
                  const paid = Number(deleteTarget.paidAmount ?? 0);
                  const cashBack = deleteTarget.paymentMethod === "CASH" ? (paid > 0.005 ? paid : Number(deleteTarget.total ?? 0)) : paid;
                  return cashBack > 0.005
                    ? t("ui.theSupplierPaymentItPaidIsReversed")
                    : t("ui.nothingWasCollectedSoNoCashIsReversed");
                })(),
                // Its own sentence: the dialog printed «لسه ما اتحصلش أي مبلغ»
                // twice, once for the payment and once for the shipping, and two
                // identical lines read as one fact repeated by mistake.
                Number(deleteTarget.shippingCost ?? 0) > 0.005
                  ? t("ui.theShippingCostItPaidIsReversed")
                  : t("ui.noShippingWasPaidOnThisOrder"),
                t("ui.theBalanceOfP1IsPutBack", { p1: deleteTarget.supplier?.name ?? "—" }),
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
        onConfirm={(reason) => void deleteOrder(reason)}
      />

      {viewingOrder && (
        <FormModal open={!!viewingOrder} onClose={() => setViewingOrder(null)} title={t("ui.viewPurchaseInvoice")}>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-purple-700">
              <span className="text-sm font-bold">{t("ui.purchaseInvoice_2")}</span>
              <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${statusColors[viewingOrder.status] || ""}`}>{STATUS_LABELS(t)[viewingOrder.status] || viewingOrder.status}</span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <p className="text-xs text-gray-500">{t("common.company")}</p>
                <p className="text-sm font-medium">{viewingOrder.company?.name || companies.find(c => c.id === viewingOrder.companyId)?.name || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("purchases.supplier")}</p>
                <p className="text-sm font-medium">{viewingOrder.supplier.name}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("purchases.orderNumber")}</p>
                <p className="text-sm font-medium">{viewingOrder.orderNumber || viewingOrder.invoiceNumber || displayOrderReference(viewingOrder.id, "PO")}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("common.date")}</p>
                <p className="text-sm font-medium"><DateTimeCell value={viewingOrder.orderDate || viewingOrder.createdAt} /></p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("ui.paymentMethod")}</p>
                <p className="text-sm font-medium">{PAYMENT_METHOD_LABELS(t)[viewingOrder.paymentMethod || "CREDIT"] || (viewingOrder.paymentMethod === "CASH" ? t("ui.cash_3") : t("ui.credit"))}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("ui.paymentStatus")}</p>
                {(() => {
                  const pm = viewingOrder.paymentMethod || "CREDIT";
                  const paid = Number(viewingOrder.paidAmount ?? (pm === "CASH" ? viewingTotals.netTotal : 0));
                  const due = Math.max(0, viewingTotals.netTotal - paid);
                  return (
                    <p className={`text-sm font-semibold ${due <= 0 ? "text-emerald-700" : "text-amber-700"}`}>
                      {due <= 0 ? t("ui.paidInFull_2") : t("ui.creditP1EgpRemaining", { p1: formatNumberAr(due) })}
                      {paid > 0 && due > 0 ? t("ui.paidP1Egp_2", { p1: formatNumberAr(paid) }) : ""}
                    </p>
                  );
                })()}
              </div>
            </div>
            {((viewingOrder.discountAmount ?? 0) > 0 || (viewingOrder.shippingCost ?? 0) > 0) && (
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-4">
                <div><span className="block text-xs text-gray-500">{t("ui.discount")}</span><b className="text-amber-700">{t("ui.p1Egp_2", { p1: formatNumberAr(viewingTotals.discountAmount) })}</b></div>
                <div><span className="block text-xs text-gray-500">{t("ui.invoiceNetToTheSupplier")}</span><b>{t("ui.p1Egp_2", { p1: formatNumberAr(viewingTotals.netTotal) })}</b></div>
                <div><span className="block text-xs text-gray-500">{t("ui.transportCostsFromTheTreasury")}</span><b>{t("ui.p1Egp_2", { p1: formatNumberAr(viewingTotals.shippingCost) })}</b></div>
                <div><span className="block text-xs text-gray-500">{t("ui.totalCost")}</span><b className="text-indigo-700">{t("ui.p1Egp_2", { p1: formatNumberAr(viewingTotals.totalCost) })}</b></div>
              </div>
            )}
            <div className="overflow-x-auto rounded-lg border border-gray-200">
              <table className="w-full min-w-[560px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.product")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.quantity")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.unitPrice")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.lineTotal")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {viewingOrder.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 text-sm">{it.product.name}</td>
                      <td className="px-3 py-2 text-sm">{it.quantity}</td>
                      <td className="px-3 py-2 text-sm">{formatNumberAr(it.unitPrice)}</td>
                      <td className="px-3 py-2 text-sm">{formatNumberAr(it.quantity * it.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50">
                  <tr>
                    <td colSpan={3} className="px-3 py-2 text-end text-sm font-medium text-slate-700">{t("purchases.total")}</td>
                    <td className="px-3 py-2 text-sm font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(viewingTotals.netTotal) })}</td>
                  </tr>
                  {(() => {
                    const pm = viewingOrder.paymentMethod || "CREDIT";
                    const paid = Number(viewingOrder.paidAmount ?? (pm === "CASH" ? viewingTotals.netTotal : 0));
                    const due = Math.max(0, viewingTotals.netTotal - paid);
                    return (
                      <>
                        <tr>
                          <td colSpan={3} className="px-3 py-1.5 text-end text-xs font-medium text-emerald-700">{t("ui.theAmountPaidToThe")}</td>
                          <td className="px-3 py-1.5 text-xs font-bold text-emerald-800">{t("ui.p1Egp_2", { p1: formatNumberAr(paid) })}</td>
                        </tr>
                        <tr>
                          <td colSpan={3} className="px-3 py-1.5 text-end text-xs font-medium text-purple-700">{t("ui.remainingToTheSupplierCredit")}</td>
                          <td className={`px-3 py-1.5 text-xs font-bold ${due > 0 ? "text-purple-950 font-extrabold" : "text-emerald-700"}`}>
                            {due > 0 ? t("ui.p1Egp", { p1: formatNumberAr(due) }) : t("ui.p1EgpNet", { p1: formatNumberAr(0) })}
                          </td>
                        </tr>
                      </>
                    );
                  })()}
                </tfoot>
              </table>
            </div>
            {viewingOrder.notes && (
              <div>
                <p className="text-xs text-gray-500">{t("common.notes")}</p>
                <p className="text-sm">{viewingOrder.notes}</p>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {/* A plain link, so opening the print never leaves an empty tab. */}
              <a
                href={`/print/purchase/${encodeURIComponent(viewingOrder.id)}?format=invoice&lang=${locale === "en" ? "en" : "ar"}`}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-2 text-sm font-semibold text-white hover:bg-purple-700"
              ><Printer size={15} />{t("ui.print")}</a>
              {canEditOrder && (
                <button onClick={() => { const o = viewingOrder; setViewingOrder(null); openEditOrder(o); }} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Pencil size={15} />{t("common.edit")}</button>
              )}
            </div>
          </div>
        </FormModal>
      )}

      {viewingIc && (
        <FormModal open={!!viewingIc} onClose={() => setViewingIc(null)} title={t("ui.viewInternalInvoice")}>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-indigo-700">
              <span className="text-sm font-bold">{t("ui.internalInvoice")}</span>
              <span className="text-xs opacity-80">{viewingIc.invoiceNumber}</span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <p className="text-xs text-gray-500">{t("purchases.sellerCompany")}</p>
                <p className="text-sm font-medium">{viewingIc.fromCompany?.name || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("purchases.buyerCompany")}</p>
                <p className="text-sm font-medium">{viewingIc.toCompany?.name || "—"}</p>
              </div>
              {viewingIc.customer && (
                <div>
                  <p className="text-xs text-gray-500">{t("sales.customer")}</p>
                  <p className="text-sm font-medium">{viewingIc.customer.name}</p>
                </div>
              )}
              <div>
                <p className="text-xs text-gray-500">{t("common.date")}</p>
                <p className="text-sm font-medium"><DateTimeCell value={viewingIc.invoiceDate || viewingIc.createdAt} /></p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("sales.paymentMethod")}</p>
                <p className="text-sm font-medium">{viewingIc.paymentMethod === "CASH" ? t("sales.cash") : t("sales.credit")}</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-lg border border-gray-200">
              <table className="w-full min-w-[560px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.product")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.quantity")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.unitPrice")}</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("purchases.lineTotal")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {viewingIc.items && viewingIc.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 text-sm">{it.product?.name || "—"}</td>
                      <td className="px-3 py-2 text-sm">{it.quantity}</td>
                      <td className="px-3 py-2 text-sm">{formatNumberAr(it.unitPrice)}</td>
                      <td className="px-3 py-2 text-sm">{formatNumberAr(it.quantity * it.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50">
                  <tr>
                    <td colSpan={3} className="px-3 py-2 text-end text-sm font-medium text-slate-700">{t("purchases.total")}</td>
                    <td className="px-3 py-2 text-sm font-bold text-slate-900">{formatNumberAr(viewingIc.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {canEditIntercompany && (
                <button onClick={() => { setViewingIc(null); openEditIc(viewingIc); }} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700"><Pencil size={15} />{t("common.edit")}</button>
              )}
            </div>
          </div>
        </FormModal>
      )}

      {showIcForm && editingIc && (
        <FormModal open={showIcForm} onClose={() => { setShowIcForm(false); setEditingIc(null); }} title={t("ui.editInternalInvoice")} wide>
          <form noValidate onSubmit={handleInterSave} className="space-y-5">
            <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-indigo-700">
              <span className="text-sm font-bold">{t("ui.editInternalInvoice")}</span>
              <span className="text-xs opacity-80">{t("ui.edit")}</span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="sellerCompany" className="block text-sm font-medium text-slate-700">{t("purchases.sellerCompany")}</label>
                <select id="sellerCompany" value={interForm.fromCompanyId} onChange={(e) => setInterForm({ ...interForm, fromCompanyId: e.target.value })} className={inputClass} required>
                  <option value="">{t("purchases.sellerCompany")}</option>
                  {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="buyerCompany" className="block text-sm font-medium text-slate-700">{t("purchases.buyerCompany")}</label>
                <select id="buyerCompany" value={interForm.toCompanyId} onChange={(e) => setInterForm({ ...interForm, toCompanyId: e.target.value })} className={inputClass} required>
                  <option value="">{t("purchases.buyerCompany")}</option>
                  {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>
              <SelectWithAdd
                label={t("sales.customer")}
                value={interForm.customerId}
                onChange={(v) => setInterForm({ ...interForm, customerId: v })}
                options={customers.map((c) => ({ value: c.id, label: c.name }))}
                placeholder={t("sales.customer")}
                required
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
                  setInterForm((f) => ({ ...f, customerId: item.id }));
                  toastSuccess(t("ui.theCustomerWasAdded"));
                }}
              />
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">{t("ui.engineerOptional")}</label>
                <SearchableSelect value={interForm.engineerId} onChange={(v) => setInterForm({ ...interForm, engineerId: v })} options={engineers.map((en) => ({ value: en.id, label: en.name }))} placeholder={t("ui.engineerOptional")} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="orderType" className="block text-sm font-medium text-slate-700">{t("sales.orderType")}</label>
                <select id="orderType" value={interForm.orderType} onChange={(e) => setInterForm({ ...interForm, orderType: e.target.value })} className={inputClass}>
                  <option value="MACHINE_SALE">{t("sales.machineSale")}</option>
                  <option value="SPARE_PART_SALE">{t("sales.sparePartSale")}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="paymentMethod-2" className="block text-sm font-medium text-slate-700">{t("sales.paymentMethod")} ({t("sales.customer")})</label>
                <select id="paymentMethod-2" value={interForm.paymentMethod} onChange={(e) => setInterForm({ ...interForm, paymentMethod: e.target.value, paidAmount: e.target.value === "CASH" ? "" : interForm.paidAmount })} className={inputClass}>
                  <option value="CREDIT">{t("sales.credit")}</option>
                  <option value="CASH">{t("sales.cash")}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">{t("ui.amountPaidByTheCustomer", { p1: interForm.paymentMethod !== "CASH" ? t("ui.theCreditDownPayment") : "" })}</label>
                {interForm.paymentMethod === "CASH" ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">
                    {t("ui.p1EgpPaidFullyIn", { p1: formatNumberAr(livePurchaseIcTotals.customerTotal) })}
                  </div>
                ) : (
                  <input type="number" min="0" step="0.01" placeholder={t("ui.0FullyOnCredit")} value={interForm.paidAmount} onChange={(e) => setInterForm({ ...interForm, paidAmount: e.target.value })} className={inputClass} />
                )}
                {interForm.paymentMethod !== "CASH" && (
                  <div className="flex justify-between text-xs text-amber-800 bg-amber-50 rounded-lg p-2 border border-amber-200">
                    <span>{t("ui.total_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.customerTotal) })}</b></span>
                    <span>{t("ui.paid_3")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.custPaid) })}</b></span>
                    <span>{t("ui.remaining")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.custRemaining) })}</b></span>
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="internalPaymentMethod" className="block text-sm font-medium text-slate-700">{t("purchases.internalPaymentMethod")}</label>
                <select id="internalPaymentMethod" value={interForm.internalPaymentMethod} onChange={(e) => setInterForm({ ...interForm, internalPaymentMethod: e.target.value, internalPaidAmount: e.target.value === "CASH" ? "" : interForm.internalPaidAmount })} className={inputClass}>
                  <option value="CREDIT">{t("sales.credit")}</option>
                  <option value="CASH">{t("sales.cash")}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">{t("ui.paidInTheInternalSale", { p1: interForm.internalPaymentMethod !== "CASH" ? t("ui.theCreditDownPayment") : "" })}</label>
                {interForm.internalPaymentMethod === "CASH" ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">
                    {t("ui.p1EgpPaidFullyIn", { p1: formatNumberAr(livePurchaseIcTotals.internalTotal) })}
                  </div>
                ) : (
                  <input type="number" min="0" step="0.01" placeholder={t("ui.0FullyOnCredit")} value={interForm.internalPaidAmount} onChange={(e) => setInterForm({ ...interForm, internalPaidAmount: e.target.value })} className={inputClass} />
                )}
                {interForm.internalPaymentMethod !== "CASH" && (
                  <div className="flex justify-between text-xs text-purple-800 bg-purple-50 rounded-lg p-2 border border-purple-200">
                    <span>{t("ui.total_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.internalTotal) })}</b></span>
                    <span>{t("ui.paid_4")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.intPaid) })}</b></span>
                    <span>{t("ui.remaining")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(livePurchaseIcTotals.intRemaining) })}</b></span>
                  </div>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={interForm.isTaxInvoice} onChange={(e) => setInterForm({ ...interForm, isTaxInvoice: e.target.checked })} className="h-4 w-4" />
                {t("ui.taxInvoice")}
              </label>
              <div className="space-y-1.5">
                <label htmlFor="taxRate" className="block text-sm font-medium text-slate-700">{t("sales.taxRate")} (%)</label>
                <input id="taxRate" type="number" value={interForm.taxRate} onChange={(e) => setInterForm({ ...interForm, taxRate: e.target.value })} className={inputClass} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="discount" className="block text-sm font-medium text-slate-700">{t("sales.discount")}</label>
                <input id="discount" type="number" value={interForm.discount} onChange={(e) => setInterForm({ ...interForm, discount: e.target.value })} className={inputClass} />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-slate-700">{t("purchases.items")}</h3>
                <button type="button" onClick={() => setInterRows((rows) => appendRow(rows, blankInterRow()))} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800"><Plus size={16} />{t("purchases.addRow")}</button>
              </div>
              <div className="space-y-3">
                {interRows.map((row, idx) => (
                  <div key={row.rowId} className="rounded-lg border border-gray-200 bg-white p-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(260px,2.2fr)_100px_140px_140px_140px_auto]">
                      <div>
                        <SelectWithAdd
                          label={t("sales.product")}
                          value={row.productId}
                          onChange={(v) => updateInterRow(idx, "productId", v)}
                          options={products.map((p) => ({ value: p.id, label: p.name }))}
                          placeholder={t("purchases.selectProduct")}
                          onCustomAdd={() => {
                            setActiveProductRowIdx(idx);
                            setIsIntercompanyProductAdd(true);
                            setShowProductModal(true);
                          }}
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
                            { key: "wholesalePrice", label: t("ui.wholesalePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                            { key: "retailPrice", label: t("ui.retailPrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                          ]}
                          quickAddDefaults={{
                            companyId: interForm.toCompanyId || interForm.fromCompanyId || (companies[0]?.id ?? ""),
                            productType: "SPARE_PART",
                          }}
                          quickAddEndpoint="/api/products"
                          notifyEntities={["products", "inventory"]}
                          onQuickAddSuccess={(item) => {
                            setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                            updateInterRow(idx, "productId", item.id);
                            toastSuccess(t("ui.theProductWasAddedAnd"));
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="quantity-2" className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.quantity")}</label>
                        <input id="quantity-2" type="number" placeholder={t("purchases.quantity")} value={row.quantity} onChange={(e) => updateInterRow(idx, "quantity", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                      </div>
                      <div>
                        <label htmlFor="internalPrice" className="mb-1.5 block text-sm font-medium text-slate-700">{t("ui.internalPrice")}</label>
                        <input id="internalPrice" type="number" placeholder={t("ui.internalPrice")} value={row.internalPrice} onChange={(e) => updateInterRow(idx, "internalPrice", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                      </div>
                      <div>
                        <label htmlFor="customerPrice" className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.customerPrice")}</label>
                        <input id="customerPrice" type="number" placeholder={t("purchases.customerPrice")} value={row.customerPrice} onChange={(e) => updateInterRow(idx, "customerPrice", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                      </div>
                      <div>
                        <label htmlFor="costPrice" className="mb-1.5 block text-sm font-medium text-slate-700">{t("purchases.costPrice")}</label>
                        <input id="costPrice" type="number" placeholder={t("purchases.costPrice")} value={row.costPrice} onChange={(e) => updateInterRow(idx, "costPrice", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                      </div>
                      {interRows.length > 1 && (
                        <button type="button" onClick={() => setInterRows((rows) => removeRowAt(rows, idx))} className="mt-7 inline-flex h-11 w-11 items-center justify-center self-start rounded-lg border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100"><Trash2 size={16} /></button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="notes-2" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
              <textarea id="notes-2" placeholder={t("common.notes")} value={interForm.notes} onChange={(e) => setInterForm({ ...interForm, notes: e.target.value })} className={inputClass} rows={2} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setShowIcForm(false); setEditingIc(null); }} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"><X size={15} />{t("common.cancel")}</button>
              <SubmitButton loading={saving} label={t("purchases.saveOrder")} />
            </div>
          </form>
        </FormModal>
      )}

      <ProductFormModal
        key={showProductModal ? "open" : "closed"}
        open={showProductModal}
        onClose={() => {
          setShowProductModal(false);
          setActiveProductRowIdx(null);
        }}
        companies={companies}
        initialCompanyId={isIntercompanyProductAdd ? (interForm.toCompanyId || interForm.fromCompanyId || form.companyId) : form.companyId}
        onSuccess={(newProduct) => {
          setProducts((prev) => (prev.some((p) => p.id === newProduct.id) ? prev : [...prev, newProduct]));
          if (activeProductRowIdx !== null) {
            if (isIntercompanyProductAdd) {
              if (interRows[activeProductRowIdx]) {
                const purchasePriceNum = newProduct.purchasePrice != null ? Number(newProduct.purchasePrice) : null;
                setInterRows((rows) =>
                  rows.map((line, lineIndex) =>
                    lineIndex === activeProductRowIdx
                      ? {
                          ...line,
                          productId: newProduct.id,
                          costPrice:
                            purchasePriceNum != null && !Number.isNaN(purchasePriceNum) && purchasePriceNum > 0
                              ? String(purchasePriceNum)
                              : line.costPrice,
                        }
                      : line,
                  ),
                );
              }
            } else {
              if (itemRows[activeProductRowIdx]) {
                const purchasePriceNum = newProduct.purchasePrice != null ? Number(newProduct.purchasePrice) : null;
                setItemRows((rows) =>
                  rows.map((line, lineIndex) =>
                    lineIndex === activeProductRowIdx
                      ? {
                          ...line,
                          productId: newProduct.id,
                          unitPrice:
                            purchasePriceNum != null && !Number.isNaN(purchasePriceNum) && purchasePriceNum > 0
                              ? String(purchasePriceNum)
                              : line.unitPrice,
                        }
                      : line,
                  ),
                );
                if (newProduct.id) {
                  loadPriceHistory([newProduct.id], form.companyId);
                }
              }
            }
          }
          toastSuccess(t("ui.theProductWasAddedAnd"));
        }}
      />

      <ImpactPreviewDialog
        open={impactLoading || Boolean(impactPreview) || Boolean(impactError)}
        preview={impactPreview}
        loading={impactLoading}
        busy={impactBusy}
        error={impactError}
        onCancel={() => {
          if (impactBusy) return;
          pendingPurchasePayload.current = null;
          setImpactPreview(null);
          setImpactError(null);
        }}
        onConfirm={() => {
          const payload = pendingPurchasePayload.current;
          if (!payload) return;
          confirmedPurchasePayload.current = payload;
          setImpactBusy(true);
          setImpactPreview(null);
          setImpactError(null);
          void handleCreate();
        }}
      />
    </div>
  );
}
