"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { successMessage } from "@/lib/success-message";
import { newClientRequestId } from "@/lib/client-request-id";
import { buildReturnLinesFromInvoice } from "@/lib/return-lines";
import { useRouter, useSearchParams } from "next/navigation";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { Plus, RotateCcw, Trash2, Pencil, Eye, Save, Undo2, BadgeCheck, Ban } from "lucide-react";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import { returnSettlementSplit } from "@/lib/return-settlement";
import SearchableSelect from "@/components/SearchableSelect";
import PrintMenu from "@/components/PrintMenu";
import PrinterLoader from "@/components/PrinterLoader";
import { useI18n, type TFn } from "@/i18n/context";
import { useToast, useConfirm, useReasonConfirm } from "@/components/UIProvider";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import SubmitButton from "@/components/SubmitButton";
import { DateTimeCell } from "@/components/DateTimeCell";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import Pagination from "@/components/Pagination";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { apiErrorMessage } from "@/lib/api-client";
import { returnValueForLine } from "@/lib/sales-return-value";
import { displayOrderReference } from "@/lib/order-reference";
import { formatNumberAr } from "@/lib/format-number";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { usePermissions } from "@/components/PermissionsProvider";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Company { id: string; name: string; nameAr?: string; }
interface Customer { id: string; name: string; }
interface Supplier { id: string; name: string; }
interface Product { id: string; name: string; pricingTiers?: Record<string, number | null> | null; }
interface Warehouse { id: string; name: string; companyId: string; }

interface ReturnOption {
  id: string;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  sku?: string | null;
  stock?: number;
  purchasePrice?: number | null;
  wholesalePrice?: number | null;
  retailPrice?: number | null;
}

interface ReturnOptions {
  customers: ReturnOption[];
  suppliers: ReturnOption[];
  products: ReturnOption[];
}

interface InvoiceItemOption {
  id: string;
  productId: string;
  productName: string;
  /** The store this invoice line shipped from. */
  warehouseId?: string | null;
  warehouseName?: string | null;
  sku?: string | null;
  unitPrice: number;
  discount?: number | null;
  quantity: number;
  returnedQuantity: number;
  availableQuantity: number;
  stock?: number;
}

interface InvoiceOption {
  id: string;
  orderNumber?: string | null;
  invoiceNumber?: string | null;
  orderDate?: string | null;
  createdAt?: string | null;
  status?: string | null;
  total?: number;
  paidAmount?: number | null;
  creditUsed?: number | null;
  discount?: number | null;
  discountType?: string | null;
  taxRate?: number | null;
  customer?: { id: string; name: string } | null;
  supplier?: { id: string; name: string } | null;
  items: InvoiceItemOption[];
}

interface ReturnLine {
  key: string;
  /** The invoice line this quantity comes back from, so it returns to its own store. */
  invoiceItemId?: string;
  productId: string;
  quantity: string;
  unitPrice: string;
}

interface ReturnRecord {
  id: string;
  returnNumber?: string | null;
  companyId: string;
  type: string;
  status: string;
  quantity: number;
  unitPrice: number;
  total: number;
  reason: string | null;
  /** How an approved return paid the money back: CREDIT or CASH. */
  settlementMode?: string | null;
  priceTier: string | null;
  createdAt: string;
  customerId?: string | null;
  supplierId?: string | null;
  warehouseId?: string | null;
  productId: string;
  salesOrderId?: string | null;
  salesOrderItemId?: string | null;
  purchaseOrderId?: string | null;
  purchaseOrderItemId?: string | null;
  company?: Company;
  customer?: Customer | null;
  supplier?: Supplier | null;
  product?: Product | null;
  warehouse?: Warehouse | null;
  salesOrder?: { id: string; invoiceNumber?: string | null; total?: number; paidAmount?: number; creditUsed?: number } | null;
  salesOrderItem?: { id: string; unitPrice: number; quantity: number } | null;
  purchaseOrder?: { id: string; orderNumber?: string | null; total?: number; paidAmount?: number } | null;
  purchaseOrderItem?: { id: string; unitPrice: number; quantity: number } | null;
}

function displayReturnOrderRef(item: Pick<ReturnRecord, "salesOrder" | "purchaseOrder">): string {
  // The invoice number is what the customer's paper says; the id-derived
  // reference is only a fallback for a row that has no number.
  if (item.salesOrder?.id) return item.salesOrder.invoiceNumber || displayOrderReference(item.salesOrder.id, "SO");
  if (item.purchaseOrder?.id) {
    return item.purchaseOrder.orderNumber || displayOrderReference(item.purchaseOrder.id, "PO");
  }
  return "—";
}

const RETURN_TYPE_LABELS = (t: TFn): Record<string, string> => ({
  SALE_RETURN: t("ui.salesReturn"),
  PURCHASE_RETURN: t("ui.purchaseReturn"),
});

const RETURN_STATUS_LABELS = (t: TFn): Record<string, string> => ({
  PENDING: t("ui.pending"),
  APPROVED: t("ui.approved"),
  REJECTED: t("ui.rejected"),
  REVERSED: t("ui.reversed"),
  COMPLETED: t("ui.completed"),
});

/** Always show the human number; legacy rows without one get a short stable code, never the raw cuid. */
function displayReturnNumber(item: { id: string; returnNumber?: string | null }): string {
  return item.returnNumber || `RET-${item.id.slice(-6).toUpperCase()}`;
}

const statusClasses: Record<string, string> = {
  PENDING: "bg-yellow-100 text-yellow-800",
  APPROVED: "bg-blue-100 text-blue-800",
  REJECTED: "bg-red-100 text-red-800",
  REVERSED: "bg-purple-100 text-purple-800",
  COMPLETED: "bg-green-100 text-green-800",
};

export default function ReturnsPage() {
  const { t, dir } = useI18n();
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();
  const askReason = useReasonConfirm();
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  // Approving a purchase return brings cash back, so the screen asks which
  // treasury receives it instead of letting the server pick the default.
  const [approveTarget, setApproveTarget] = useState<{ id: string; companyId: string } | null>(null);
  const [approveTreasuryId, setApproveTreasuryId] = useState("");
  const [approveTreasuries, setApproveTreasuries] = useState<Array<{ id: string; name: string; companyId: string | null; isDefault?: boolean }>>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  /** The id this save attempt sends, reused until the return is recorded. */
  const saveRequestId = useRef<string>("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const [options, setOptions] = useState<ReturnOptions>({ customers: [], suppliers: [], products: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");

  const [form, setForm] = useState({
    companyId: "",
    type: "SALE_RETURN" as "SALE_RETURN" | "PURCHASE_RETURN",
    customerId: "",
    supplierId: "",
    reason: "",
  });

  const [lines, setLines] = useState<ReturnLine[]>([
    { key: "line-1", productId: "", quantity: "1", unitPrice: "" },
  ]);

  const [viewingReturn, setViewingReturn] = useState<ReturnRecord | null>(null);
  const [editingReturn, setEditingReturn] = useState<ReturnRecord | null>(null);

  // Links from a customer or a supplier arrive as ?customer= / ?supplier=.
  const searchParams = useSearchParams();
  const router = useRouter();
  const customerFilter = searchParams.get("customer") ?? "";
  const supplierFilter = searchParams.get("supplier") ?? "";
  const returnsUrl = (() => {
    const params = new URLSearchParams();
    if (customerFilter) params.set("customer", customerFilter);
    if (supplierFilter) params.set("supplier", supplierFilter);
    const query = params.toString();
    return query ? `/api/returns?${query}` : "/api/returns";
  })();

  const fetchData = async () => {
    try {
      const [returnsRes, companiesRes] = await Promise.all([
        fetch(returnsUrl, { cache: "no-store" }),
        fetch("/api/companies"),
      ]);
      if (!returnsRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await returnsRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }

      const returnData = await returnsRes.json();
      const companiesData = await companiesRes.json();

      setReturns(Array.isArray(returnData) ? returnData : []);
      setCompanies(Array.isArray(companiesData) ? companiesData : []);
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);
  const { refresh, refreshing } = useAutoRefresh(fetchData, ["returns", "sales", "purchases", "customers", "suppliers", "products", "inventory"]);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  const fetchOptions = async (companyId: string) => {
    if (!companyId) {
      setOptions({ customers: [], suppliers: [], products: [] });
      return;
    }
    setOptionsLoading(true);
    try {
      const res = await fetch(`/api/returns/options?companyId=${encodeURIComponent(companyId)}`);
      const data = await res.json();
      setOptions({
        customers: Array.isArray(data?.customers) ? data.customers : [],
        suppliers: Array.isArray(data?.suppliers) ? data.suppliers : [],
        products: Array.isArray(data?.products) ? data.products : [],
      });
    } catch {
      setOptions({ customers: [], suppliers: [], products: [] });
    } finally {
      setOptionsLoading(false);
    }
  };

  const fetchInvoices = async (companyId: string, type: "SALE_RETURN" | "PURCHASE_RETURN", partyId: string) => {
    if (!companyId || !partyId) {
      setInvoices([]);
      return;
    }
    setInvoicesLoading(true);
    try {
      const endpoint = type === "SALE_RETURN" ? "sales-orders" : "purchase-orders";
      const partyParam = type === "SALE_RETURN" ? "customerId" : "supplierId";
      const res = await fetch(
        `/api/returns/${endpoint}?companyId=${encodeURIComponent(companyId)}&${partyParam}=${encodeURIComponent(partyId)}`
      );
      const data = await res.json();
      setInvoices(Array.isArray(data) ? data : []);
    } catch {
      setInvoices([]);
    } finally {
      setInvoicesLoading(false);
    }
  };

  const handleTypeChange = (type: "SALE_RETURN" | "PURCHASE_RETURN") => {
    setForm((prev) => ({ ...prev, type, customerId: "", supplierId: "" }));
    setInvoices([]);
    setSelectedInvoiceId("");
    setLines([{ key: `line-${Date.now()}`, productId: "", quantity: "1", unitPrice: "" }]);
  };

  const handleCompanyChange = (companyId: string) => {
    setForm((prev) => ({ ...prev, companyId, customerId: "", supplierId: "" }));
    setInvoices([]);
    setSelectedInvoiceId("");
    setLines([{ key: `line-${Date.now()}`, productId: "", quantity: "1", unitPrice: "" }]);
    void fetchOptions(companyId);
  };

  const handlePartyChange = (partyId: string) => {
    setForm((prev) =>
      prev.type === "SALE_RETURN" ? { ...prev, customerId: partyId } : { ...prev, supplierId: partyId }
    );
    setSelectedInvoiceId("");
    setInvoices([]);
    setLines([{ key: `line-${Date.now()}`, productId: "", quantity: "1", unitPrice: "" }]);
    if (partyId) void fetchInvoices(form.companyId, form.type, partyId);
  };

  const handleInvoiceChange = (invoiceId: string) => {
    setSelectedInvoiceId(invoiceId);
    const invoice = invoices.find((row) => row.id === invoiceId) ?? null;
    // The rows come from the invoice itself: every item with a returnable
    // quantity, its real unit value, and an EMPTY quantity. One empty row with
    // quantity 1 was the defect: it named no product and could post a return of
    // something nobody chose.
    const built = buildReturnLinesFromInvoice(invoice?.items, (item) => {
      const value = invoiceUnitValue(invoice, item as InvoiceItemOption, 1);
      return value ? value.unitPrice : item.unitPrice;
    });
    if (built.length === 0) {
      setLines([{ key: `line-${Date.now()}`, productId: "", quantity: "", unitPrice: "" }]);
      return;
    }
    const stamp = Date.now();
    setLines(built.map((line, index) => ({ key: `line-${stamp}-${index}`, ...line })));
  };

  const selectedInvoice = useMemo(
    () => invoices.find((invoice) => invoice.id === selectedInvoiceId) ?? null,
    [invoices, selectedInvoiceId]
  );

  const invoiceNumberLabel = (invoice: InvoiceOption) =>
    invoice.orderNumber ||
    invoice.invoiceNumber ||
    displayOrderReference(invoice.id, form.type === "SALE_RETURN" ? "SO" : "PO");

  // One invoice can ship the same product from two stores. The screen lists the
  // invoice LINES so a returned unit goes back to the store it came from.
  const invoiceItemFor = (invoiceItemId: string) =>
    selectedInvoice?.items.find((item) => item.id === invoiceItemId) ?? null;

  // What one returned unit is actually worth: its share of the invoice after the
  // line and order discounts, plus its share of the tax. The screen must show the
  // same figure the server stores, otherwise the accountant reads one number and
  // the ledger holds another.
  const invoiceUnitValue = (invoice: InvoiceOption | null, item: InvoiceItemOption | null, qty = 1) => {
    if (!invoice || !item) return null;
    return returnValueForLine(
      {
        discount: invoice.discount ?? 0,
        discountType: invoice.discountType ?? "FIXED",
        taxRate: invoice.taxRate ?? 0,
        items: invoice.items.map((line) => ({
          id: line.id,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discount: line.discount ?? 0,
        })),
      },
      item.id,
      Math.max(1, qty)
    );
  };

  const invoiceAvailableItems = selectedInvoice?.items.filter((item) => item.availableQuantity > 0) ?? [];

  // What this return is worth right now, and how the approval will split it.
  // The server pays back only what the customer really paid; the rest of the
  // return clears his balance. Saying the numbers here is the difference
  // between an accountant who knows what the voucher will be and one who finds
  // out after the fact.
  const expectedReturnValue = (() => {
    if (form.type !== "SALE_RETURN" || !selectedInvoice) return 0;
    let sum = 0;
    for (const line of lines) {
      const invoiceItem = selectedInvoice.items.find((item) => item.id === line.invoiceItemId);
      if (!invoiceItem) continue;
      const qty = Math.max(1, Number(line.quantity) || 0);
      const value = invoiceUnitValue(selectedInvoice, invoiceItem, qty);
      if (value) sum += value.total;
    }
    return Math.round(sum * 100) / 100;
  })();

  const expectedRefundSplit = (() => {
    if (!selectedInvoice || expectedReturnValue <= 0) return null;
    const invoiceTotal = Number(selectedInvoice.total ?? 0);
    const cashPaid = Math.max(0, Number(selectedInvoice.paidAmount ?? 0) - Number(selectedInvoice.creditUsed ?? 0));
    const nonCashPool = Math.max(0, invoiceTotal - cashPaid);
    const toDebt = Math.min(expectedReturnValue, nonCashPool);
    const cash = Math.round((expectedReturnValue - toDebt) * 100) / 100;
    return { cash, toDebt: Math.round(toDebt * 100) / 100 };
  })();

  const updateLine = (key: string, patch: Partial<ReturnLine>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const handleProductChange = (key: string, invoiceItemId: string) => {
    const invoiceItem = invoiceItemFor(invoiceItemId);
    if (invoiceItem) {
      const value = form.type === "SALE_RETURN" ? invoiceUnitValue(selectedInvoice, invoiceItem, 1) : null;
      updateLine(key, {
        invoiceItemId: invoiceItem.id,
        productId: invoiceItem.productId,
        unitPrice: String(value ? value.unitPrice : invoiceItem.unitPrice ?? 0),
      });
      return;
    }
    const product = options.products.find((p) => p.id === invoiceItemId);
    const suggested =
      form.type === "SALE_RETURN"
        ? product?.retailPrice ?? product?.wholesalePrice ?? 0
        : product?.purchasePrice ?? product?.wholesalePrice ?? 0;
    updateLine(key, { invoiceItemId: undefined, productId: invoiceItemId, unitPrice: String(suggested ?? 0) });
  };

  const filteredReturns = useMemo(() => {
    return returns.filter((item) => {
      const matchesType = !typeFilter || item.type === typeFilter;
      const matchesCompany = !companyFilter || item.companyId === companyFilter;
      const customerName = item.customer?.name ?? "";
      const supplierName = item.supplier?.name ?? "";
      const productName = item.product?.name ?? "";
      const orderNum = item.salesOrder?.id
        ? `${item.salesOrder.invoiceNumber || displayOrderReference(item.salesOrder.id, "SO")} ${item.salesOrder.id}`
        : "";
      const purchaseOrderNum = item.purchaseOrder?.id
        ? `${item.purchaseOrder.orderNumber ?? ""} ${displayOrderReference(item.purchaseOrder.id, "PO")} ${item.purchaseOrder.id}`
        : "";
      return matchesType && matchesCompany && (
        matchesQuery(displayReturnNumber(item), search) ||
        matchesQuery(customerName, search) ||
        matchesQuery(supplierName, search) ||
        matchesQuery(productName, search) ||
        matchesQuery(orderNum, search) ||
        matchesQuery(purchaseOrderNum, search) ||
        matchesQuery(item.reason ?? "", search) ||
        matchesQuery(RETURN_TYPE_LABELS(t)[item.type] ?? item.type, search)
      );
    });
  }, [returns, search, typeFilter, companyFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredReturns.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedReturns = filteredReturns.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const exportReturns = () => ({
    headers: [
      t("common.type"),
      t("common.company"),
      t("common.product"),
      t("returns.documentNumber"),
      t("returns.customerSupplier"),
      t("returns.quantity"),
      t("returns.unitPrice"),
      t("returns.total"),
      t("common.status"),
    ],
    rows: filteredReturns.map((item) => [
      RETURN_TYPE_LABELS(t)[item.type] || item.type,
      item.company?.nameAr || item.company?.name || "",
      item.product?.name || "",
      displayReturnNumber(item),
      item.customer?.name || item.supplier?.name || "",
      String(item.quantity),
      String(item.unitPrice),
      String(item.total),
      RETURN_STATUS_LABELS(t)[item.status] || item.status,
    ]),
  });

  const totals = useMemo(() => {
    // Only approved returns affect stock and balances; rejected ones get their own card.
    const approved = returns.filter((i) => i.status === "APPROVED");
    const rejected = returns.filter((i) => i.status === "REJECTED");
    const saleReturns = approved.filter((i) => i.type === "SALE_RETURN").length;
    const purchaseReturns = approved.filter((i) => i.type === "PURCHASE_RETURN").length;
    const totalValue = approved.reduce((sum, i) => sum + Number(i.total || 0), 0);
    const rejectedValue = rejected.reduce((sum, i) => sum + Number(i.total || 0), 0);
    // A reversed return is neither approved nor rejected; without its own card it
    // disappeared from every count while still sitting in the table.
    const reversed = returns.filter((i) => i.status === "REVERSED");
    const reversedValue = reversed.reduce((sum, i) => sum + Number(i.total || 0), 0);
    return {
      approvedCount: approved.length,
      rejectedCount: rejected.length,
      reversedCount: reversed.length,
      saleReturns,
      purchaseReturns,
      totalValue,
      rejectedValue,
      reversedValue,
    };
  }, [returns]);

  const formTotal = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitPrice || 0), 0);

  // A new return is shown with what it will move before it is recorded. The
  // numbers come from the preview endpoint, which runs the same creation the
  // save runs inside a transaction that is rolled back.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingReturnPayload = useRef<Record<string, unknown> | null>(null);
  const confirmedReturnPayload = useRef<Record<string, unknown> | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();

    const partyId = form.type === "SALE_RETURN" ? form.customerId : form.supplierId;
    if (!form.companyId || !partyId) {
      toastError(form.type === "SALE_RETURN" ? t("ui.pleaseChooseTheCompanyAnd") : t("ui.pleaseChooseTheCompanyAnd_2"));
      return;
    }
    if (!selectedInvoiceId || !selectedInvoice) {
      toastError(form.type === "SALE_RETURN" ? t("ui.aSalesInvoiceMustBe") : t("ui.aPurchaseInvoiceMustBe"));
      return;
    }
    if (lines.length === 0 || lines.some((line) => !line.productId)) {
      toastError(t("ui.pleaseChooseAProductFor"));
      return;
    }
    if (lines.some((line) => !Number.isInteger(Number(line.quantity)) || Number(line.quantity) <= 0)) {
      toastError(t("ui.theQuantityMustBeA"));
      return;
    }
    for (const line of lines) {
      const invoiceItem = invoiceItemFor(line.invoiceItemId ?? "");
      if (!invoiceItem) {
        toastError(t("ui.oneOfTheProductsIs"));
        return;
      }
      if (Number(line.quantity) > invoiceItem.availableQuantity) {
        toastError(
          t("ui.theReturnedQuantityOfP1", { p1: invoiceItem.productName, p2: invoiceItem.availableQuantity })
        );
        return;
      }
    }

    const payload = {
      companyId: form.companyId,
      type: form.type,
      ...(form.type === "SALE_RETURN"
        ? { customerId: form.customerId, salesOrderId: selectedInvoiceId }
        : { supplierId: form.supplierId, purchaseOrderId: selectedInvoiceId }),
      reason: form.reason,
      // One id per save attempt: a double click records one return, not two.
      clientRequestId: saveRequestId.current || (saveRequestId.current = newClientRequestId("ret")),
      items: lines.map((line) => ({
        productId: line.productId,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        // The invoice line, so the return goes back to the store it came from.
        ...(form.type === "SALE_RETURN"
          ? { salesOrderItemId: line.invoiceItemId }
          : { purchaseOrderItemId: line.invoiceItemId }),
      })),
    };

    // What the return will move, before it is recorded.
    if (confirmedReturnPayload.current !== payload) {
      pendingReturnPayload.current = payload;
      setImpactPreview(null);
      setImpactError(null);
      setImpactLoading(true);
      try {
        const res = await fetch("/api/returns/preview", {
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

    await saveReturn(payload);
  };

  /** The save itself, once the impact has been shown and confirmed. */
  const saveReturn = async (payload: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await fetch("/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        toastError(data?.error || t("ui.couldNotRecordTheReturn"));
        return;
      }

      setShowForm(false);
      saveRequestId.current = "";
      confirmedReturnPayload.current = null;
      pendingReturnPayload.current = null;
      setImpactPreview(null);
      resetForm();
      if (data && typeof data === "object" && "id" in data) {
        setReturns((prev) => [data as ReturnRecord, ...prev]);
      } else if (Array.isArray(data?.created) && data.created.length > 0) {
        setReturns((prev) => [...(data.created as ReturnRecord[]), ...prev]);
      }
      await fetchData();
      notifyDataChanged(["returns", "sales", "purchases", "customers", "suppliers", "products", "inventory", "settlements", "treasury"]);
      toastSuccess(t("ui.theReturnWasRecordedPending"));
    } catch {
      toastError(t("ui.anErrorOccurredWhileRecording"));
    } finally {
      setSaving(false);
    }
  };

  const closeImpact = () => {
    if (impactBusy) return;
    pendingReturnPayload.current = null;
    setImpactPreview(null);
    setImpactError(null);
  };

  const confirmImpact = async () => {
    const payload = pendingReturnPayload.current;
    if (!payload) return;
    setImpactBusy(true);
    confirmedReturnPayload.current = payload;
    setImpactPreview(null);
    setImpactError(null);
    pendingReturnPayload.current = null;
    try {
      await saveReturn(payload);
    } finally {
      setImpactBusy(false);
    }
  };

  const handleDelete = (id: string) => {
    // The dialog names the record and says what the money and the stock will do:
    // a list of identical "delete this return?" dialogs is how the wrong row
    // gets deleted, and «سيتم الحذف» alone tells nobody what comes back.
    setDeleteTarget(returns.find((row) => row.id === id) ?? null);
  };

  const deleteReturn = async (reason: string) => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/returns/${target.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setDeleteError(data?.error || t("ui.couldNotDelete"));
        return;
      }
      setDeleteTarget(null);
      setReturns((prev) => prev.filter((item) => item.id !== target.id));
      await fetchData();
      notifyDataChanged(["returns", "sales", "purchases", "customers", "suppliers", "products", "inventory", "settlements", "treasury"]);
      toastSuccess(successMessage({ action: "deleted", entity: "مرتجع" }));
    } catch {
      toastError(t("ui.anErrorOccurredWhileDeleting_2"));
    } finally {
      setDeleteBusy(false);
    }
  };

  // How an approved return gives the money back. «رصيد دائن» is the default:
  // nothing leaves the treasury, and the next invoice spends it. «نقدي» posts a
  // payment voucher for the part the customer really paid.
  const [deleteTarget, setDeleteTarget] = useState<ReturnRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [settleTarget, setSettleTarget] = useState<ReturnRecord | null>(null);
  const [settlement, setSettlement] = useState<"credit" | "cash">("credit");

  const handleApprove = async (id: string) => {
    const target = returns.find((item) => item.id === id);
    if (target?.type === "PURCHASE_RETURN") {
      setApproveTarget({ id, companyId: target.companyId });
      setApproveTreasuryId("");
      fetch("/api/treasury?includeShared=true", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : []))
        .then((rows) => {
          if (!Array.isArray(rows)) return;
          setApproveTreasuries(rows);
          const usable = rows.filter(
            (tr: { companyId: string | null }) => tr.companyId === target.companyId || tr.companyId === null,
          );
          const fallback = usable.find((tr: { isDefault?: boolean }) => tr.isDefault) ?? usable[0];
          if (fallback) setApproveTreasuryId(fallback.id);
        })
        .catch(() => undefined);
      return;
    }
    // The numbers come from the record itself, not from the list row: a row
    // that arrived without its invoice (a fresh save, a stale list) used to fall
    // through to the plain confirmation and approve on credit without ever
    // offering the choice.
    const record = await loadReturnRecord(id);
    if (!record) {
      toastError(t("common.error"));
      return;
    }
    // No excess paid means nothing to choose: the return only clears debt.
    // The gate is the excess itself, not the cash figure: cash is zero in
    // credit mode by definition, so testing it hid the choice every time.
    if (!settlementSplitFor(record, "credit").hasChoice) {
      if (!(await confirmAction({ message: t("ui.approvingTheReturnPostsThe") }))) return;
      await handleStatusChange(id, "APPROVED", {}, { settlement: "credit" });
      return;
    }
    setSettlement("credit");
    setSettleTarget(record);
  };

  /** The return as the server holds it, with its invoice and what was paid. */
  const loadReturnRecord = async (id: string): Promise<ReturnRecord | null> => {
    const known = returns.find((item) => item.id === id);
    if (known?.salesOrder || known?.purchaseOrder) return known;
    try {
      const res = await fetch(`/api/returns/${id}`, { cache: "no-store" });
      if (!res.ok) return known ?? null;
      const fresh = (await res.json()) as ReturnRecord;
      setReturns((prev) => prev.map((item) => (item.id === id ? { ...item, ...fresh } : item)));
      return fresh;
    } catch {
      return known ?? null;
    }
  };

  /** What an approval pays back in cash and what it clears from the balance. */
  const settlementSplitFor = (record: ReturnRecord, mode?: "credit" | "cash") => {
    const order = record.salesOrder ?? record.purchaseOrder;
    return returnSettlementSplit({
      returnTotal: Number(record.total) || 0,
      invoiceTotal: Number(order?.total ?? 0),
      paidAmount: Number(order?.paidAmount ?? 0),
      creditUsed: Number((record.salesOrder as { creditUsed?: number } | null)?.creditUsed ?? 0),
      // The split depends on how the money comes back: cash pays out the excess,
      // credit keeps it on the account. Without the mode the cash figure was
      // always zero.
      settlement: mode ?? (record.settlementMode === "cash" ? "cash" : "credit"),
    });
  };

  /**
   * What undoing an approval really undoes, in numbers: the units go back to
   * their store, the payment voucher is cancelled, and the party's balance
   * comes back. A bare «متابعة؟» left the accountant guessing what he was
   * about to move.
   */
  const reverseWarningFor = (record: ReturnRecord) => {
    const split = settlementSplitFor(record);
    const parts = [
      t("ui.reverseLineStock", {
        p1: formatNumberAr(record.quantity),
        p2: record.product?.name ?? record.productId,
        p3: record.warehouse?.name ?? t("ui.mainWarehouse"),
      }),
    ];
    if (split.cash > 0) {
      parts.push(
        t(record.type === "SALE_RETURN" ? "ui.reverseLineCashOut" : "ui.reverseLineCashIn", {
          p1: formatNumberAr(split.cash),
        }),
      );
    }
    if (split.toDebt > 0) {
      const party = record.customer?.name ?? record.supplier?.name ?? "";
      if (party) parts.push(t("ui.reverseLineDebt", { p1: party, p2: formatNumberAr(split.toDebt) }));
    }
    parts.push(t("ui.reverseLineConfirm"));
    return parts.join(" · ");
  };

  const handleReject = async (id: string) => {
    if (!(await confirmAction({ message: t("ui.rejectingTheReturnLeavesIt") }))) return;
    await handleStatusChange(id, "REJECTED");
  };

  const handleReverse = async (id: string) => {
    const record = returns.find((item) => item.id === id);
    if (
      !(await confirmAction({
        title: t("ui.reverseTheApproval"),
        message: record ? reverseWarningFor(record) : t("ui.reversingTheApprovalPutsThe"),
        dismissOnBackdrop: false,
      }))
    )
      return;
    await handleStatusChange(id, "REJECTED");
  };

  const handleStatusChange = async (
    id: string,
    status: string,
    overdraft: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string; allowNegativeStock?: boolean } = {},
    extra: { treasuryId?: string; settlement?: "credit" | "cash" } = {},
  ) => {
    try {
      const res = await fetch(`/api/returns/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ...extra, ...overdraft }),
      });
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        if (data?.code === "NEGATIVE_STOCK_CONFIRM_REQUIRED") {
          // The reversal takes units back out and the store may not have them.
          // Refusing made a wrong return permanent, so the question is asked
          // with the numbers and the reversal goes through on a clear yes.
          const confirmed = await confirmAction({
            title: t("ui.reverseTheApproval"),
            message: apiErrorMessage(data, t),
            confirmLabel: t("ui.continueAndSave"),
            dismissOnBackdrop: false,
          });
          if (!confirmed) {
            toastError(t("common.cancelledNotice"));
            return;
          }
          await handleStatusChange(id, status, { ...overdraft, allowNegativeStock: true }, extra);
          return;
        }
        if (isInsufficientFunds(data)) {
          // A sales-return refund pays cash out of the treasury: the numbers
          // come from the server and the reason is required before it posts.
          const acceptance = await askOverdraftAcceptance(askReason, data);
          if (!acceptance) {
            toastError(t("common.cancelledNotice"));
            return;
          }
          await handleStatusChange(id, status, acceptance);
          return;
        }
        toastError(apiErrorMessage(data, t) || t("ui.couldNotUpdate"));
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toastError(apiErrorMessage(data, t) || t("ui.couldNotUpdate"));
        return;
      }
      await fetchData();
      notifyDataChanged(["returns", "sales", "purchases", "customers", "suppliers", "products", "inventory", "settlements", "treasury"]);
      toastSuccess(successMessage({ action: "updated", entity: "مرتجع" }));
    } catch {
      toastError(t("ui.anErrorOccurredWhileUpdating"));
    }
  };

  const resetForm = () => {
    setForm({ companyId: "", type: "SALE_RETURN", customerId: "", supplierId: "", reason: "" });
    setOptions({ customers: [], suppliers: [], products: [] });
    setInvoices([]);
    setSelectedInvoiceId("");
    setLines([{ key: `line-${Date.now()}`, productId: "", quantity: "1", unitPrice: "" }]);
  };

  // The page is readable by roles that may not write to it: every write action
  // here (create, approve, reject, reverse, edit, delete) follows the matrix.
  const { canAct } = usePermissions();
  const canAdd = canAct("returns", "add");
  const canEdit = canAct("returns", "edit");
  const canDelete = canAct("returns", "delete");

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.sales.surface} ${SECTION_THEME.sales.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="sales" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{t("returns.title")}</h1>
          </div>
        </div>
        {canAdd && (
        <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700">
          <Plus size={16} />
          {t("returns.addReturn")}
        </button>
        )}
      </div>

      <StatsCards
        section="sales"
        columns={6}
        stats={[
          // Every row in the table is counted exactly once across these cards:
          // approved + rejected + reversed = the rows below.
          { label: t("returns.totalReturns"), value: formatNumberAr(totals.approvedCount), icon: <Undo2 size={18} />, tone: "violet" },
          { label: t("returns.salesReturns"), value: formatNumberAr(totals.saleReturns), icon: <BadgeCheck size={18} />, tone: "green" },
          { label: t("returns.purchaseReturns"), value: formatNumberAr(totals.purchaseReturns), icon: <Ban size={18} />, tone: "rose" },
          { label: t("returns.approvedValue"), value: t("ui.p1Egp", { p1: formatNumberAr(totals.totalValue) }), icon: <RotateCcw size={18} />, tone: "amber" },
          { label: t("returns.rejectedReturns"), value: t("ui.p1P2Egp_3", { p1: formatNumberAr(totals.rejectedCount), p2: formatNumberAr(totals.rejectedValue) }), icon: <Ban size={18} />, tone: "slate" },
          { label: t("returns.reversedReturns"), value: t("ui.p1P2Egp_3", { p1: formatNumberAr(totals.reversedCount), p2: formatNumberAr(totals.reversedValue) }), icon: <Undo2 size={18} />, tone: "purple" },
        ]}
      />

      {(customerFilter || supplierFilter) && (
        <div className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{customerFilter ? t("ui.showingOneCustomerSReturns") : t("ui.showingOneSupplierSReturns")}</span>
          <button onClick={() => router.replace("/returns")} className="self-start text-xs font-semibold text-sky-700 underline">
            {t("ui.showAllReturns")}
          </button>
        </div>
      )}

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:flex-wrap">
          <div className="w-full lg:flex-1 lg:max-w-80">
            <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("returns.searchPlaceholder")} className="w-full" />
          </div>
          <div className="flex gap-2 md:ms-auto">
            <FilterSelect
              value={typeFilter}
              onChange={(v) => { setTypeFilter(v); setPage(1); }}
              options={[
                { value: "SALE_RETURN", label: RETURN_TYPE_LABELS(t).SALE_RETURN },
                { value: "PURCHASE_RETURN", label: RETURN_TYPE_LABELS(t).PURCHASE_RETURN },
              ]}
              allLabel={`${t("returns.typeFilter")} — ${t("common.all")}`}
              className="lg:w-56"
            />
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="returns" title={t("returns.title")} filename="returns" getRows={exportReturns} />
            <ExportButton filename="returns" getExport={exportReturns} disabled={filteredReturns.length === 0} />
            <span className="text-[11px] leading-4 text-gray-500" title={t("ui.theExportBringsEveryReturn")}>
              {t("ui.theExportBringsEveryStatus")}
              <br />
              {t("ui.notOnlyTheApprovedOnes")}
            </span>
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={7} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : returns.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : filteredReturns.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.type")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.product")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("returns.documentNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("returns.customerSupplier")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.orderNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("returns.quantity")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("returns.unitPrice")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("returns.total")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
              {pagedReturns.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {pagedReturns.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="whitespace-nowrap rounded-full bg-violet-100 px-2.5 py-1 text-xs font-medium text-violet-700">
                        {RETURN_TYPE_LABELS(t)[item.type] || item.type}
                      </span>
                    </td>
                    <td className="px-4 py-3">{item.company?.nameAr || item.company?.name || "—"}</td>
                    <td className="px-4 py-3">{item.product?.name || "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs"><span dir="ltr">{displayReturnNumber(item)}</span></td>
                    <td className="px-4 py-3">{item.customer?.name || item.supplier?.name || "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-500"><span dir="ltr">{displayReturnOrderRef(item)}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium">{item.quantity}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatNumberAr(item.unitPrice)}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold">{formatNumberAr(item.total)}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${statusClasses[item.status] || "bg-slate-100 text-slate-700"}`}>
                        {RETURN_STATUS_LABELS(t)[item.status] || item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        <RowAction label={t("common.view")} icon={<Eye size={14} />} onClick={() => setViewingReturn(item)} />
                        <PrintMenu type="return" id={item.id} />
                        {canDelete && (item.status === "REJECTED" || item.status === "REVERSED") && (
                          <RowAction label={t("ui.deleteTheRecord")} hint={t("ui.deleteTheRecordItsFinancial")} icon={<Trash2 size={14} />} onClick={() => handleDelete(item.id)} tone="danger" />
                        )}
                        {item.status === "PENDING" && (
                          <>
                            {canEdit && <RowAction label={"اعتماد المرتجع (يرحّل المخزون والخزينة والرصيد)"} icon={<BadgeCheck size={14} />} onClick={() => handleApprove(item.id)} tone="success" />}
                            {canEdit && <RowAction label={"رفض المرتجع"} icon={<Ban size={14} />} onClick={() => handleReject(item.id)} tone="warning" />}
                            {canEdit && <RowAction label={t("common.edit")} icon={<Pencil size={14} />} onClick={() => { setEditingReturn(item); }} tone="primary" />}
                            {canDelete && <RowAction label={t("common.delete")} icon={<Trash2 size={14} />} onClick={() => handleDelete(item.id)} tone="danger" />}
                          </>
                        )}
                        {canEdit && item.status === "APPROVED" && (
                          <RowAction label={t("ui.reverseTheApproval")} hint={t("ui.reverseTheApprovalPutsBack")} icon={<Undo2 size={14} />} onClick={() => handleReverse(item.id)} tone="warning" />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {filteredReturns.length > 0 && (
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filteredReturns.length} pageSize={PAGE_SIZE} />
        )}
      </div>

      <FormModal open={showForm} onClose={() => { setShowForm(false); resetForm(); }} title={t("returns.addReturn")} wide>
        <form noValidate onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="company" className="block text-sm font-medium text-gray-700">{t("common.company")}</label>
              <select id="company" className={inputClass} value={form.companyId} onChange={(e) => handleCompanyChange(e.target.value)} required>
                <option value="">{t("common.selectOption")}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="type" className="block text-sm font-medium text-gray-700">{t("common.type")}</label>
              <select id="type" className={inputClass} value={form.type} onChange={(e) => handleTypeChange(e.target.value as "SALE_RETURN" | "PURCHASE_RETURN")}>
                <option value="SALE_RETURN">{RETURN_TYPE_LABELS(t).SALE_RETURN}</option>
                <option value="PURCHASE_RETURN">{RETURN_TYPE_LABELS(t).PURCHASE_RETURN}</option>
              </select>
            </div>
          </div>

          {form.companyId && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-gray-700">
                {form.type === "SALE_RETURN" ? t("ui.customer_2") : t("ui.supplier_2")}
              </label>
              {optionsLoading ? (
                <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-500">
                  <PrinterLoader size="sm" label={t("common.loading")} />
                </div>
              ) : (
                <SearchableSelect
                  key={`${form.companyId}-${form.type}`}
                  value={form.type === "SALE_RETURN" ? form.customerId : form.supplierId}
                  onChange={handlePartyChange}
                  options={(form.type === "SALE_RETURN" ? options.customers : options.suppliers).map((party) => ({
                    value: party.id,
                    label: `${party.name}${party.companyName ? ` — ${party.companyName}` : ""}`,
                  }))}
                  placeholder={t("common.selectOption")}
                  required
                />
              )}
            </div>
          )}

          {form.companyId && (form.type === "SALE_RETURN" ? form.customerId : form.supplierId) && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-gray-700">
                {form.type === "SALE_RETURN" ? t("ui.salesInvoice") : t("ui.purchaseInvoice")}
              </label>
              {invoicesLoading ? (
                <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-500">
                  <PrinterLoader size="sm" label={t("common.loading")} />
                </div>
              ) : invoices.length === 0 ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
                  {form.type === "SALE_RETURN"
                    ? t("ui.thisCustomerHasNoInvoices")
                    : t("ui.thisSupplierHasNoInvoices")}
                </p>
              ) : (
                <select
                  className={inputClass}
                  value={selectedInvoiceId}
                  onChange={(e) => handleInvoiceChange(e.target.value)}
                  required
                >
                  <option value="">{t("common.selectOption")}</option>
                  {invoices.map((invoice) => {
                    const date = invoice.orderDate || invoice.createdAt;
                    return (
                      <option key={invoice.id} value={invoice.id}>
                        {invoiceNumberLabel(invoice)}
                        {date ? ` — ${new Date(date).toLocaleDateString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo" })}` : ""}
                        {invoice.total != null ? t("ui.p1Egp_5", { p1: formatNumberAr(Number(invoice.total)) }) : ""}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>
          )}

          {form.companyId && !optionsLoading && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                {form.type === "SALE_RETURN"
                  ? t("ui.theQuantityWillBeAdded")
                  : t("ui.theQuantityWillBeDeducted")}
              </p>
              {expectedRefundSplit && expectedRefundSplit.cash + expectedRefundSplit.toDebt > 0 && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900">
                  {t("ui.refundSplitExpected", {
                    p1: formatNumberAr(expectedRefundSplit.cash),
                    p2: formatNumberAr(expectedRefundSplit.toDebt),
                  })}
                </p>
              )}
            </div>
          )}

          {/* ت21 — the return is valued at the order line's price, so the
              variance account only moves when the cost actually received into
              inventory differs from that price. The screen used to leave that
              for the accountant to work out from the journal. */}
          {form.type === "PURCHASE_RETURN" && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
              <p className="font-semibold text-slate-800">إزاي مردود الشراء بيتقيّم في القيود</p>
              <p>
                قيمة المرتجع بتتسجل بسعر بند أمر الشراء نفسه (السعر اللي اشتريت بيه)، مش بسعر تاني بتكتبه هنا.
                المخزون بيتخصم بالتكلفة اللي دخلت بيه فعلاً.
              </p>
              <p>
                الفرق بين الاتنين بيتسجل على حساب «5003 فروق أسعار المشتريات»:
                لو رجّعت بسعر أعلى من التكلفة اللي دخلت المخزون الحساب بيتقفل دائن، ولو أقل بيتقفل مدين.
                ولو السعرين زي بعض — وهو الحالة العادية — الحساب مابيتحركش خالص، وده صح مش خطأ.
              </p>
            </div>
          )}

          {selectedInvoice ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-sm font-medium text-gray-700">{t("returns.selectProduct")}</label>
                <button
                  type="button"
                  onClick={() =>
                    setLines((prev) => [
                      ...prev,
                      { key: `line-${Date.now()}-${prev.length}`, productId: "", quantity: "1", unitPrice: "" },
                    ])
                  }
                  disabled={invoiceAvailableItems.length === 0 || lines.length >= invoiceAvailableItems.length}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <Plus size={14} />
                  {t("ui.addAProduct")}
                </button>
              </div>

              {invoiceAvailableItems.length === 0 ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
                  {t("ui.everyItemOnThisInvoice")}
                </p>
              ) : (
                lines.map((line, index) => {
                  // The row the person picked, not a lookup by product: one
                  // product can sit on two invoice lines with two different
                  // stores, and looking it up by product showed the first line's
                  // store (or the main one) while the return went to the line
                  // that was actually chosen.
                  const invoiceItem = invoiceItemFor(line.invoiceItemId ?? "");
                  const available = invoiceItem?.availableQuantity ?? 0;
                  const lineQty = Math.max(1, Number(line.quantity || 0));
                  const lineValue =
                    invoiceItem && form.type === "SALE_RETURN" ? invoiceUnitValue(selectedInvoice, invoiceItem, lineQty) : null;
                  const grossUnit = invoiceItem?.unitPrice ?? 0;
                  const netPerUnit = lineValue ? Math.round((lineValue.net / lineQty) * 100) / 100 : 0;
                  const taxPerUnit = lineValue ? Math.round((lineValue.tax / lineQty) * 100) / 100 : 0;
                  const discountPerUnit = lineValue ? Math.round((grossUnit - netPerUnit) * 100) / 100 : 0;
                  return (
                    <div key={line.key} className="grid gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 md:grid-cols-[2fr_1fr_1fr_1fr_auto] md:items-end">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-gray-600">{t("ui.productP1", { p1: index + 1 })}</label>
                        <SearchableSelect
                          value={line.invoiceItemId ?? ""}
                          onChange={(value) => handleProductChange(line.key, value)}
                          options={invoiceAvailableItems.map((item) => ({
                            value: item.id,
                            label: `${item.productName}${item.warehouseName ? ` — ${item.warehouseName}` : ""} — ${t("ui.availableP1", { p1: item.availableQuantity })}`,
                          }))}
                          disabledValues={lines.filter((other) => other.key !== line.key && other.invoiceItemId).map((other) => other.invoiceItemId as string)}
                          placeholder={t("common.selectOption")}
                          required
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-gray-600">{t("ui.warehouse")}</label>
                        <p className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm text-slate-700">
                          {invoiceItem?.warehouseName ?? (line.invoiceItemId ? t("ui.mainWarehouse") : "—")}
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="quantity" className="block text-xs font-medium text-gray-600">{t("returns.quantity")}</label>
                        <input id="quantity"
                          type="number"
                          min={1}
                          max={available || undefined}
                          className={inputClass}
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                          required
                        />
                        {invoiceItem && (
                          <p className="text-xs text-gray-500">
                            {t("ui.soldP1ReturnedBeforeP2", { p1: invoiceItem.quantity, p2: invoiceItem.returnedQuantity, p3: available })}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="unitPrice" className="block text-xs font-medium text-gray-600">{t("returns.unitPrice")}</label>
                        <input id="unitPrice"
                          type="number"
                          min={0}
                          step="0.01"
                          className={`${inputClass} bg-gray-100`}
                          value={line.unitPrice}
                          readOnly
                          placeholder="0.00"
                          required
                        />
                        <p className="text-xs text-gray-500">
                          {lineValue
                            ? t("ui.invoicePriceP1DiscountP2", { p1: formatNumberAr(grossUnit), p2: formatNumberAr(discountPerUnit), p3: formatNumberAr(taxPerUnit), p4: formatNumberAr(lineValue.unitPrice) })
                            : t("ui.thePriceFromTheInvoice")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((row) => row.key !== line.key))}
                        disabled={lines.length === 1}
                        className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                        title={t("common.delete")}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              {form.type === "SALE_RETURN"
                ? t("ui.chooseTheCustomerAndThen")
                : t("ui.chooseTheSupplierAndThen")}
            </p>
          )}

          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <span className="text-sm font-medium text-gray-600">{t("returns.total")}</span>
            <span className="text-lg font-bold text-slate-900">{formatNumberAr(formTotal)}</span>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="notes" className="block text-sm font-medium text-gray-700">{t("common.notes")}</label>
            <textarea id="notes" rows={3} className={inputClass} value={form.reason} onChange={(e) => setForm((prev) => ({ ...prev, reason: e.target.value }))} placeholder={t("returns.reasonPlaceholder")} />
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
            <button type="button" onClick={() => { setShowForm(false); resetForm(); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
              {t("common.cancel")}
            </button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-violet-600 hover:bg-violet-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      {/* What the return will move, before it is recorded. Same component the
          other money screens use; the numbers come from the server. */}
      <ImpactPreviewDialog
        open={Boolean(impactPreview) || impactLoading || Boolean(impactError)}
        preview={impactPreview}
        loading={impactLoading}
        busy={impactBusy}
        error={impactError}
        onCancel={closeImpact}
        onConfirm={() => void confirmImpact()}
      />

      <FormModal open={!!viewingReturn} onClose={() => setViewingReturn(null)} title={t("returns.returnDetails")}>
        {viewingReturn && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.type")}</span><span className="mt-1 block font-medium">{RETURN_TYPE_LABELS(t)[viewingReturn.type]}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.company")}</span><span className="mt-1 block font-medium">{viewingReturn.company?.nameAr || viewingReturn.company?.name}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.product")}</span><span className="mt-1 block font-medium">{viewingReturn.product?.name}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("returns.customerSupplier")}</span><span className="mt-1 block font-medium">{viewingReturn.customer?.name || viewingReturn.supplier?.name || "—"}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("returns.orderRef")}</span><span className="mt-1 block font-medium" dir="ltr">{displayReturnOrderRef(viewingReturn)}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("returns.quantity")}</span><span className="mt-1 block font-medium">{viewingReturn.quantity}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                <span className="block text-xs text-gray-500">{t("ui.howWasItSettled")}</span>
                <span className="mt-1 block font-medium">
                  {viewingReturn.settlementMode === "CASH"
                    ? t(viewingReturn.type === "PURCHASE_RETURN" ? "ui.settlementSupplierCash" : "ui.settlementCash")
                    : viewingReturn.settlementMode === "CREDIT"
                      ? t(viewingReturn.type === "PURCHASE_RETURN" ? "ui.settlementSupplierCredit" : "ui.settlementCredit")
                      : "—"}
                </span>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("returns.unitPrice")}</span><span className="mt-1 block font-medium">{formatNumberAr(viewingReturn.unitPrice)}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("returns.total")}</span><span className="mt-1 block font-bold">{formatNumberAr(viewingReturn.total)}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.status")}</span><span className={`mt-1 block rounded-full px-2 py-0.5 text-xs font-medium inline-block w-fit ${statusClasses[viewingReturn.status]}`}>{RETURN_STATUS_LABELS(t)[viewingReturn.status]}</span></div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><span className="block text-xs text-gray-500">{t("common.date")}</span><span className="mt-1 block font-medium"><DateTimeCell value={viewingReturn.createdAt} /></span></div>
            </div>
            {viewingReturn.reason && (
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm"><span className="block text-xs text-gray-500 mb-1">{t("common.notes")}</span><p>{viewingReturn.reason}</p></div>
            )}
            <div className="flex justify-end">
              <button onClick={() => setViewingReturn(null)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">{t("common.close")}</button>
            </div>
          </div>
        )}
      </FormModal>

      {/* One step, not two: the person approving picks how the money comes back
          and reads the number for the choice before confirming. */}
      <FormModal
        open={!!settleTarget}
        onClose={() => setSettleTarget(null)}
        title={t("ui.approveTheReturn")}
      >

      {settleTarget && (() => {
          const creditSplit = settlementSplitFor(settleTarget, "credit");
          const cashSplit = settlementSplitFor(settleTarget, "cash");
          const line =
            settlement === "credit"
              ? t("ui.settlementCreditLine", { p1: formatNumberAr(creditSplit.excess), p2: formatNumberAr(creditSplit.toDebt) })
              : t("ui.settlementCashLine", { p1: formatNumberAr(cashSplit.cash), p2: formatNumberAr(cashSplit.toDebt) });
          return (
            <div className="space-y-4">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
                <p>
                  <span className="text-gray-500">{t("returns.documentNumber")}:</span>{" "}
                  <span className="font-medium">{settleTarget.returnNumber ?? settleTarget.id}</span>
                </p>
                <p>
                  <span className="text-gray-500">{t("returns.total")}:</span>{" "}
                  <span className="font-bold">{formatNumberAr(settleTarget.total)}</span>
                </p>
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-gray-700">{t("ui.howIsTheCustomerPaidBack")}</legend>
                <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${settlement === "credit" ? "border-emerald-400 bg-emerald-50" : "border-gray-200"}`}>
                  <input
                    type="radio"
                    name="settlement"
                    value="credit"
                    checked={settlement === "credit"}
                    onChange={() => setSettlement("credit")}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-semibold text-slate-800">{t("ui.settlementCredit")}</span>
                    <span className="block text-xs text-slate-600">{t("ui.settlementCreditHint")}</span>
                  </span>
                </label>
                <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${settlement === "cash" ? "border-emerald-400 bg-emerald-50" : "border-gray-200"}`}>
                  <input
                    type="radio"
                    name="settlement"
                    value="cash"
                    checked={settlement === "cash"}
                    onChange={() => setSettlement("cash")}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-semibold text-slate-800">{t("ui.settlementCash")}</span>
                    <span className="block text-xs text-slate-600">{t("ui.settlementCashHint")}</span>
                  </span>
                </label>
              </fieldset>
              <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800" data-testid="settlement-line">
                {line}
              </p>
              <div className="flex justify-end gap-2">
                <button onClick={() => setSettleTarget(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50">
                  {t("common.cancel")}
                </button>
                <button
                  onClick={async () => {
                    const target = settleTarget;
                    setSettleTarget(null);
                    await handleStatusChange(target.id, "APPROVED", {}, { settlement });
                  }}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
                >
                  {t("ui.approveTheReturn")}
                </button>
              </div>
            </div>
          );
        })()}
      </FormModal>

      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("common.delete")}
        subject={
          deleteTarget
            ? `${displayReturnNumber(deleteTarget)} · ${deleteTarget.product?.name ?? ""} · ${formatNumberAr(Number(deleteTarget.total ?? 0))} ج.م`
            : undefined
        }
        consequences={
          deleteTarget && deleteTarget.status !== "PENDING"
            ? [
                t("ui.theReturnIsDeleted"),
                t("ui.theStockItMovedIsPutBack", {
                  p1: deleteTarget.product?.name ?? "—",
                  p2: formatNumberAr(Number(deleteTarget.quantity ?? 0)),
                }),
                t("ui.theTreasuryAmountItPaidIsPutBack", { p1: formatNumberAr(Number(deleteTarget.total ?? 0)) }),
                t("ui.theBalanceOfP1IsPutBack", {
                  p1: deleteTarget.customer?.name ?? deleteTarget.supplier?.name ?? "—",
                }),
              ]
            : [t("ui.theReturnIsDeleted"), t("ui.itIsStillWaitingForApprovalSoNothingMoved")]
        }
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={(reason) => void deleteReturn(reason)}
      />

      <FormModal open={!!editingReturn} onClose={() => setEditingReturn(null)} title={t("returns.editReturn")}>
        {editingReturn && (
          <div className="space-y-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
              <p><span className="text-gray-500">{t("common.product")}:</span> <span className="font-medium">{editingReturn.product?.name}</span></p>
              <p><span className="text-gray-500">{t("returns.quantity")}:</span> <span className="font-medium">{editingReturn.quantity}</span></p>
              <p><span className="text-gray-500">{t("returns.total")}:</span> <span className="font-bold">{formatNumberAr(editingReturn.total)}</span></p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-status" className="block text-sm font-medium text-gray-700">{t("common.status")}</label>
              <select className={inputClass} defaultValue={editingReturn.status} id="edit-status">
                <option value="PENDING">{RETURN_STATUS_LABELS(t).PENDING}</option>
                <option value="APPROVED">{RETURN_STATUS_LABELS(t).APPROVED}</option>
                <option value="REJECTED">{RETURN_STATUS_LABELS(t).REJECTED}</option>
                <option value="COMPLETED">{RETURN_STATUS_LABELS(t).COMPLETED}</option>
                {editingReturn.status === "REVERSED" && <option value="REVERSED">{RETURN_STATUS_LABELS(t).REVERSED}</option>}
              </select>
            </div>
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
              <button onClick={() => setEditingReturn(null)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">{t("common.cancel")}</button>
              <button onClick={async () => {
                const status = (document.getElementById("edit-status") as HTMLSelectElement)?.value;
                if (status) await handleStatusChange(editingReturn.id, status);
                setEditingReturn(null);
              }} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">{t("common.save")}</button>
            </div>
          </div>
        )}
      </FormModal>

      <FormModal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title={t("ui.approvingTheReturnPostsThe")}
      >
        <div className="space-y-3">
          {(() => {
            return (
              <>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-gray-700">{t("ui.howIsTheSupplierPaidBack")}</legend>
                  <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${settlement === "credit" ? "border-emerald-400 bg-emerald-50" : "border-gray-200"}`}>
                    <input type="radio" name="purchase-settlement" value="credit" checked={settlement === "credit"} onChange={() => setSettlement("credit")} className="mt-1" />
                    <span>
                      <span className="block font-semibold text-slate-800">{t("ui.settlementSupplierCredit")}</span>
                      <span className="block text-xs text-slate-600">{t("ui.settlementSupplierCreditHint")}</span>
                    </span>
                  </label>
                  <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${settlement === "cash" ? "border-emerald-400 bg-emerald-50" : "border-gray-200"}`}>
                    <input type="radio" name="purchase-settlement" value="cash" checked={settlement === "cash"} onChange={() => setSettlement("cash")} className="mt-1" />
                    <span>
                      <span className="block font-semibold text-slate-800">{t("ui.settlementSupplierCash")}</span>
                      <span className="block text-xs text-slate-600">{t("ui.settlementSupplierCashHint")}</span>
                    </span>
                  </label>
                </fieldset>
                {settlement === "cash" && (
                  <p className="text-sm text-slate-600">{t("ui.theRefundGoesBackToThe")}</p>
                )}
                {settlement === "cash" && (
          <div className="space-y-1.5">
            <label htmlFor="treasury_2" className="block text-sm font-medium text-slate-700">{t("ui.treasury_2")}</label>
            <select id="treasury_2"
              value={approveTreasuryId}
              onChange={(e) => setApproveTreasuryId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">{t("ui.chooseTheTreasury")}</option>
              {approveTreasuries
                .filter(
                  (tr) =>
                    !approveTarget || tr.companyId === approveTarget.companyId || tr.companyId === null,
                )
                .map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
            </select>
            <p className="text-[11px] text-slate-500">{t("ui.cashComesBackOnlyUpToWhat")}</p>
          </div>
                )}
              </>
            );
          })()}
          <div className="flex justify-end gap-3 border-t border-slate-200 pt-3">
            <button
              onClick={() => setApproveTarget(null)}
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={async () => {
                if (!approveTarget) return;
                if (settlement === "cash" && !approveTreasuryId) {
                  toastError(t("ui.chooseTheTreasury"));
                  return;
                }
                const target = approveTarget;
                setApproveTarget(null);
                await handleStatusChange(
                  target.id,
                  "APPROVED",
                  {},
                  { ...(settlement === "cash" && approveTreasuryId ? { treasuryId: approveTreasuryId } : {}), settlement },
                );
              }}
              className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              {t("common.confirm")}
            </button>
          </div>
        </div>
      </FormModal>
    </div>
  );
}
