"use client";

import SortableTh from "@/components/SortableTh";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import { DEFAULT_VAT_RATE, resolveTaxRate } from "@/lib/vat";
import { linePriceFor } from "@/lib/sale-line-price";
import {
  appendItemRow,
  appendRow,
  itemRowsSubtotal,
  removeRowAt,
  makeSalesItemRow,
  nextRowId,
  removeItemRow,
  type SalesItemRow,
} from "@/lib/sales-item-rows";
import { fieldErrorsFrom } from "@/lib/contact-field-errors";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { successMessage } from "@/lib/success-message";
import IntentLink from "@/components/IntentLink";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import { usePermissions } from "@/components/PermissionsProvider";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import { formatEgyptDateISO } from "@/lib/datetime";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import { ArrowLeftRight, Eye, Pencil, Plus, Printer, Receipt, RotateCcw, Save, Tags, Trash2, Wallet, X } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import StatsCards from "@/components/StatsCards";
import { useConfirm, useToast } from "@/components/UIProvider";
import { apiErrorMessage, fill, noAnswerMessage } from "@/lib/api-client";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import ContractTypeChooser from "@/components/ContractTypeChooser";
import ProductFormModal from "@/components/ProductFormModal";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import PrintMenu from "@/components/PrintMenu";
import { printInvoiceDocument } from "@/lib/print-document";
import SubmitButton from "@/components/SubmitButton";
import { DateTimeCell } from "@/components/DateTimeCell";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { displayOrderReference, salesOrderReference } from "@/lib/order-reference";
import { itemsCountLabel, netAfterTradeIn } from "@/lib/arabic-plural";
import { salesInvoiceRemaining } from "@/lib/sales-invoice-remaining";
import { customersForCompany } from "@/lib/customer-company-tabs";
import { formatNumberAr } from "@/lib/format-number";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";

const PAYMENT_METHOD_LABELS = (t: TFn): Record<string, string> => ({
  CASH: t("ui.cash_2"),
  CREDIT: t("ui.credit"),
});

const PAYMENT_STATUS_LABELS = (t: TFn): Record<string, string> => ({
  PENDING: t("ui.pending_2"),
  PARTIAL: t("ui.partial"),
  PAID: t("ui.paid_2"),
  OVERDUE: t("ui.overdue"),
});

const ORDER_TYPE_LABELS = (t: TFn): Record<string, string> => ({
  MACHINE_SALE: t("ui.machineSale"),
  SPARE_PART_SALE: t("ui.sparePartSale"),
});

const paymentStatusColors: Record<string, string> = {
  PENDING: "bg-yellow-100 text-yellow-800",
  PARTIAL: "bg-orange-100 text-orange-800",
  PAID: "bg-green-100 text-green-800",
  OVERDUE: "bg-red-100 text-red-800",
};

interface Customer { id: string; name: string; remainingDebt?: number; companyId?: string | null; companyIds?: string[]; ledgers?: { companyId?: string | null; balance: number }[]; }
interface Company { id: string; name: string; }
interface Engineer { id: string; name: string; email?: string | null; }
interface SalesCategory { id: string; name: string; companyId: string; }
interface Treasury { id: string; name: string; companyId: string | null; currentBalance?: number; isDefault?: boolean; }
interface Product { id: string; name: string; companyId?: string; productType?: string | null; retailPrice?: number | null; wholesalePrice?: number | null; purchasePrice?: number | null; pricingTiers?: Record<string, number | null> | null; description?: string | null; brand?: string | null; condition?: string | null; }
/**
 * A machine the customer handed over as part of the deal. It becomes a real
 * Product row, so the API returns it under `tradeInProduct` on the invoice
 * line — spelling that out here is what keeps the trade-in columns typed
 * instead of reached for through `any`.
 */
interface SalesItem { id: string; productId: string; quantity: number; unitPrice: number; discount: number; product: Product; tradeInProduct?: Product | null; tradeInValue: number; }
interface SalesOrder {
  id: string; invoiceNumber?: string | null; treasuryId?: string | null; companyId: string; customerId: string; engineerId?: string | null; orderType: string; status: string; total: number; discount: number;
  discountType: string; taxRate: number; paymentMethod: string; paymentStatus: string;
  notes: string | null; orderDate: string; createdAt: string; customer: Customer; company?: Company; engineer?: Engineer | null; items: SalesItem[];
  salesCategory?: SalesCategory | null;
  categoryId?: string | null;
  tradeInTotal: number; isIntercompany?: boolean; paidAmount?: number; approvedReturnTotal?: number;
  tradeInItems?: TradeInOrderItem[];
  interCompanyFromCompanyId?: string; interCompanyToCompanyId?: string; interCompanyTotal?: number;
  interCompanyInvoiceNumber?: string; internalPaymentMethod?: string; internalPaidAmount?: number;
  interCompanyFromTreasuryId?: string | null; interCompanyToTreasuryId?: string | null;
}
interface TradeInOrderItem {
  id: string;
  quantity: number;
  unitValue: number;
  serialNumber?: string | null;
  product: Product;
}
/** One item the customer hands over in a replacement invoice. */
interface TradeInRow {
  rowId: string;
  productId: string;
  name: string;
  brand: string;
  condition: string;
  quantity: string;
  value: string;
  serialNumber: string;
  notes: string;
}
type ItemRow = SalesItemRow;

const makeBlankInterForm = () => ({
  fromCompanyId: "",
  toCompanyId: "",
  customerId: "",
  engineerId: "",
  categoryId: "",
  orderType: "SPARE_PART_SALE",
  paymentMethod: "CREDIT",
  internalPaymentMethod: "CREDIT",
  paidAmount: "",
  internalPaidAmount: "",
  isTaxInvoice: false,
  taxRate: "0",
  discount: "",
  notes: "",
  fromTreasuryId: "",
  toTreasuryId: "",
  // The two stores the goods leave and arrive in: the internal sale is an
  // ownership transfer, and it used to always move the main warehouse.
  fromWarehouseId: "",
  toWarehouseId: "",
});

const makeBlankTradeInRow = (): TradeInRow => ({
  rowId: nextRowId(),
  productId: "",
  name: "",
  brand: "",
  condition: "",
  quantity: "1",
  value: "",
  serialNumber: "",
  notes: "",
});

interface InterItemRow {
  rowId: string;
  productId: string;
  quantity: string;
  internalPrice: string;
  customerPrice: string;
  costPrice: string;
}

interface PriceHistory {
  lastSalePrice: number | null;
  lastSaleTier: string | null;
  lastSaleAt: string | null;
  lastPurchasePrice: number | null;
  lastPurchaseAt: string | null;
}

// ── Negative stock on sales ────────────────────────────────────────────────
// The server owns the stock numbers. When the company has allowed it, a
// short-selling invoice is answered with 409 NEGATIVE_STOCK_CONFIRM_REQUIRED
// and the per-item shortfall — not a refusal. We show what the balance will
// become and replay the SAME payload once with allowNegativeStock, so the sale
// is recorded exactly as the user entered it. Quantities are never adjusted
// here: the balance the server writes is the real one.
interface StockShortfallView {
  productId: string;
  productName: string;
  requested: number;
  available: number;
  resultingBalance: number;
  shortage: number;
}

const STOCK_CONFIRM_REQUIRED = "NEGATIVE_STOCK_CONFIRM_REQUIRED";

const PRICE_TIER_LABELS = (t: TFn): Record<string, string> => ({
  legacyCustomer: t("ui.returningCustomer"),
  newCustomer: t("ui.newCustomer"),
  jumlaMachines: t("ui.machinesWholesaleCompany"),
  jumlaParts: t("ui.partsWholesaleCompany"),
  sectori: t("ui.retailCompany"),
  engineer: t("ui.engineer_3"),
  custom: t("ui.customPriceOptional"),
});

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

/**
 * The first price this product actually has, so a line never opens at zero just
 * because the tier it defaulted to was never filled in. Returns 0 only when the
 * product carries no price at all, which the save guard then refuses.
 */
const firstPricedTier = (product: Product | undefined): { tier: string; price: number } => {
  if (!product) return { tier: "newCustomer", price: 0 };
  for (const tier of ["newCustomer", "legacyCustomer", "jumlaMachines", "jumlaParts", "sectori", "engineer"]) {
    const price = getProductTierPrice(product, tier);
    if (price > 0) return { tier, price };
  }
  return { tier: "newCustomer", price: 0 };
};

const TIER_ORDER = ["newCustomer", "legacyCustomer", "jumlaMachines", "jumlaParts", "sectori", "engineer"];

/**
 * Recover the price tier a saved line was sold at, so editing an invoice does
 * not relabel every line "new customer". When the price matches no tier (a
 * manually agreed price) the line is shown as a free price instead.
 */
const matchPriceTier = (product: Product | undefined, unitPrice: number): string => {
  if (!product) return "newCustomer";
  for (const tier of TIER_ORDER) {
    const tierPrice = getProductTierPrice(product, tier);
    if (tierPrice > 0 && Math.abs(tierPrice - unitPrice) < 0.01) return tier;
  }
  return "custom";
};

type OrderKind = "regular" | "tradeIn" | "inter";

const orderKind = (order: SalesOrder): OrderKind => {
  if (order.isIntercompany) return "inter";
  const hasTradeIn =
    Number(order.tradeInTotal) > 0 ||
    (Array.isArray(order.tradeInItems) && order.tradeInItems.length > 0) ||
    (Array.isArray(order.items) && order.items.some((item) => Boolean(item.tradeInProduct)));
  if (hasTradeIn) return "tradeIn";
  return "regular";
};

const ORDER_KIND_STYLE: Record<OrderKind, { row: string; badge: string; dot: string }> = {
  regular: {
    row: "bg-sky-50/60 hover:bg-sky-100/70",
    badge: "bg-sky-600 text-white",
    dot: "bg-sky-600",
  },
  tradeIn: {
    row: "bg-amber-50/60 hover:bg-amber-100/70",
    badge: "bg-amber-500 text-white",
    dot: "bg-amber-500",
  },
  inter: {
    row: "bg-indigo-50/60 hover:bg-indigo-100/70",
    badge: "bg-indigo-600 text-white",
    dot: "bg-indigo-600",
  },
};

const ORDER_KIND_LABEL = (t: TFn): Record<OrderKind, string> => ({
  regular: t("ui.regularSale"),
  tradeIn: t("ui.tradeIn_2"),
  inter: t("ui.internalSale"),
});

/** A request id for one invoice attempt; the API turns a repeat into the same invoice. */
function newSaleRequestId(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function SalesPage() {
  const { t, dir, locale } = useI18n();
  const { canAct } = usePermissions();

  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const confirmAction = useConfirm();
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const [salesCategories, setSalesCategories] = useState<SalesCategory[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [inventoryByProductPerCompany, setInventoryByProductPerCompany] = useState<Record<string, Record<string, number>>>({});
  // «المتاح» reads «…» until the stock map has actually arrived, so a line never
  // shows 0 (or nothing) for the second before the fetch lands.
  const [inventoryReady, setInventoryReady] = useState(false);
  const [totalStockByProduct, setTotalStockByProduct] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  // The window that says what this invoice will change, before it is saved.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  // Items the shelf cannot cover, when the server refuses the save with
  // NEGATIVE_STOCK_CONFIRM_REQUIRED. The question is drawn in the preview card
  // itself: asking it in a second dialog over that card left «بنحسب…» on screen
  // for ever with a confirm button nobody could press.
  const [impactShortfalls, setImpactShortfalls] = useState<StockShortfallView[]>([]);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingSalePayload = useRef<Record<string, unknown> | null>(null);
  const confirmedSalePayload = useRef<Record<string, unknown> | null>(null);
  // The reader accepted selling below zero. It is an answer, not a save: the
  // invoice is saved by «تأكيد الحفظ» and nothing else. A button labelled
  // «متابعة» that wrote the invoice was a trap — a reader pressing it thinking
  // it moves to the next step had already sold the goods.
  const allowNegativeStockRef = useRef(false);
  const [savingInter, setSavingInter] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [formMode, setFormMode] = useState<"regular" | "tradeIn">("regular");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingRef = editingId ? salesOrderReference(orders.find((o) => o.id === editingId) ?? { id: editingId }) : "";
  const [viewingOrder, setViewingOrder] = useState<SalesOrder | null>(null);
  // The contract button on an invoice asks for the type first, then opens the
  // contract form pre-filled with this invoice's customer and total.
  const [contractFor, setContractFor] = useState<SalesOrder | null>(null);
  const [form, setForm] = useState({ companyId: "", customerId: "", engineerId: "", categoryId: "", orderType: "MACHINE_SALE", paymentMethod: "CASH", isTaxInvoice: false, discount: "", discountType: "FIXED", taxRate: "0", notes: "", paidAmount: "", treasuryId: "" });
  const [itemRows, setItemRows] = useState<ItemRow[]>([makeSalesItemRow("newCustomer")]);
  /** The stores the invoice can ship from, for the chosen company. */
  const [warehouses, setWarehouses] = useState<{ id: string; name: string; companyId: string; isMain: boolean }[]>([]);
  // The internal sale ships between two companies, and the page's own warehouse
  // list is scoped to the company the user works in. Choosing another company
  // there left the «من» picker with the main-warehouse placeholder only, so the
  // stock sitting in a branch store could not be sold (D57).
  const [interWarehouses, setInterWarehouses] = useState<{ id: string; name: string; companyId: string; isMain: boolean }[]>([]);
  /** Quantity on hand per warehouse per product, so the line can show its own store's figure. */
  const [stockByWarehouse, setStockByWarehouse] = useState<Record<string, Record<string, number>>>({});
  const [qtyErrors, setQtyErrors] = useState<Record<number, string>>({});
  // A half-filled line names the row it is on; the header fields name
  // themselves. Both stay under the field until the value is fixed.
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [formFieldErrors, setFormFieldErrors] = useState<{ company?: string; customer?: string; treasury?: string; items?: string; tradeIn?: string; discount?: string }>({});
  const [priceHistory, setPriceHistory] = useState<Record<string, PriceHistory>>({});
  const [priceHistoryLoading, setPriceHistoryLoading] = useState<Record<string, boolean>>({});
  // Whether the last-price lookup failed. A dropped request used to look exactly
  // like «no previous price», which is a different fact.
  const [priceHistoryFailed, setPriceHistoryFailed] = useState(false);
  const [showInterForm, setShowInterForm] = useState(false);
  const [interForm, setInterForm] = useState(makeBlankInterForm);
  const [treasuries, setTreasuries] = useState<Treasury[]>([]);
  const [interRows, setInterRows] = useState<InterItemRow[]>([{ rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" }]);
  const [showProductModal, setShowProductModal] = useState(false);
  const [activeProductRowIdx, setActiveProductRowIdx] = useState<number | null>(null);
  const itemRowsRef = useRef<HTMLDivElement | null>(null);
  const pendingRowFocus = useRef<number | null>(null);
  const [isIntercompanyProductAdd, setIsIntercompanyProductAdd] = useState(false);
  const [tradeInRows, setTradeInRows] = useState<TradeInRow[]>([makeBlankTradeInRow()]);
  const [defaultVatRate, setDefaultVatRate] = useState(DEFAULT_VAT_RATE);

  // Keep the cash treasury pointed at the invoice's own company: the list is
  // scoped to it, and the default is that company's default treasury.
  useEffect(() => {
    if (!form.companyId) return;
    const usable = treasuries.filter(
      (tr) => tr.companyId === form.companyId || tr.companyId === null,
    );
    if (usable.some((tr) => tr.id === form.treasuryId)) return;
    const fallback = usable.find((tr) => tr.isDefault) ?? usable[0];
    if (fallback) setForm((prev) => (prev.treasuryId === fallback.id ? prev : { ...prev, treasuryId: fallback.id }));
  }, [form.companyId, form.treasuryId, treasuries]);

  const liveSalesTotals = useMemo(() => {
    const subtotal = itemRowsSubtotal(itemRows);
    const tradeInVal =
      formMode === "tradeIn"
        ? tradeInRows.reduce(
            (sum, row) => sum + (parseFloat(row.quantity) || 0) * (parseFloat(row.value) || 0),
            0
          )
        : 0;
    const discVal = parseFloat(form.discount) || 0;
    // No clamping here: a discount larger than the lines is a mistake, and the
    // screen has to say so instead of quietly showing a zero total.
    const discountTooLarge =
      form.discountType === "PERCENTAGE" ? discVal > 100 : discVal > subtotal + 0.005;
    const orderDiscount =
      form.discountType === "PERCENTAGE" ? (subtotal * Math.min(discVal, 100)) / 100 : discVal;
    const taxable = Math.max(0, subtotal - orderDiscount);
    const safeTaxRate = resolveTaxRate(form.isTaxInvoice, form.taxRate, defaultVatRate);
    const taxAmount = (taxable * Math.max(0, safeTaxRate)) / 100;
    const total = Math.round((taxable + taxAmount) * 100) / 100;
    // The customer's side of a trade-in can exceed the sale: the difference is
    // his money, so it stays negative instead of being flattened to zero.
    const netAfterTradeInValue = netAfterTradeIn(total, tradeInVal);
    const netPayable = Math.max(0, netAfterTradeInValue);

    const isCredit = form.paymentMethod !== "CASH";
    const paidInput = isCredit
      ? form.paidAmount === "" ? 0 : parseFloat(form.paidAmount) || 0
      : netPayable;
    const safePaid = Math.max(0, paidInput);
    const remaining = Math.max(0, Math.round((netPayable - safePaid) * 100) / 100);
    const isOverpaid = isCredit && safePaid > netPayable;

    return {
      subtotal,
      orderDiscount,
      discountTooLarge,
      discountValue: discVal,
      taxable,
      taxAmount,
      taxRate: safeTaxRate,
      total,
      tradeInVal,
      netAfterTradeIn: netAfterTradeInValue,
      netPayable,
      paid: safePaid,
      remaining,
      isOverpaid,
      isCredit,
    };
  }, [itemRows, formMode, tradeInRows, form.discount, form.discountType, form.isTaxInvoice, form.taxRate, form.paymentMethod, form.paidAmount, defaultVatRate]);

  const liveInterTotals = useMemo(() => {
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
    const safeTaxRate = resolveTaxRate(interForm.isTaxInvoice, interForm.taxRate, defaultVatRate);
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
  }, [interRows, interForm.discount, interForm.isTaxInvoice, interForm.taxRate, interForm.paymentMethod, interForm.paidAmount, interForm.internalPaymentMethod, interForm.internalPaidAmount, defaultVatRate]);
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  // A customer's card links here with ?customer=<id>; the list and its count
  // then come from the server already narrowed to that customer.
  const searchParams = useSearchParams();
  const router = useRouter();
  const customerFilter = searchParams.get("customer") ?? "";
  // Opens on the current month so every figure in the sales cards has its rows on screen,
  // except when a customer's card sent us here: his older invoices are the point, so no month cut.
  const [dateFrom, setDateFrom] = useState(() => (customerFilter ? "" : `${formatEgyptDateISO(new Date()).slice(0, 8)}01`));
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [total, setTotal] = useState(0);
  // The order the whole list is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "orderDate", dir: "desc" });
  const [serverStats, setServerStats] = useState({ totalOrders: 0, totalValue: 0, paid: 0, unpaid: 0 });
  /** The id this invoice attempt sends, reused until the invoice is saved. */
  const saleClientRequestId = useRef<string>("");

  // The list request carries the filters and the page: the server decides which
  // orders come back and how many match, so the cards and the table agree.
  const loadOrders = useCallback(async () => {
    const query = new URLSearchParams();
    query.set("page", String(page));
    query.set("pageSize", String(PAGE_SIZE));
    if (customerFilter) query.set("customer", customerFilter);
    if (paymentFilter) query.set("paymentStatus", paymentFilter);
    if (typeFilter) query.set("orderType", typeFilter);
    if (companyFilter) query.set("company", companyFilter);
    if (dateFrom) query.set("from", dateFrom);
    if (dateTo) query.set("to", dateTo);
    if (search.trim()) query.set("q", search.trim());
    query.set("sort", sort.field);
    query.set("dir", sort.dir);
    const res = await fetch(`/api/sales?${query.toString()}`, { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json().catch(() => null);
    if (!body) return;
    const rows = Array.isArray(body.orders) ? body.orders : Array.isArray(body) ? body : [];
    setOrders(rows);
    setTotal(Number(body.total ?? rows.length));
    if (body.stats) setServerStats(body.stats);
  }, [page, customerFilter, paymentFilter, typeFilter, companyFilter, dateFrom, dateTo, search, sort.field, sort.dir]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const hasActiveFilters = paymentFilter !== "" || typeFilter !== "" || companyFilter !== "" || dateFrom !== "" || dateTo !== "" || search !== "";
  const filtered = orders;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = orders;
  const totalValue = serverStats.totalValue;
  const paid = serverStats.paid;
  const unpaid = serverStats.unpaid;
  const stats = { totalOrders: serverStats.totalOrders || total, totalValue, paid, unpaid };

  const companyProducts = (companyId: string) => {
    if (!companyId) return [];
    // Show products belonging to the selected company even if stock is 0 or negative
    const filtered = products.filter((p) => p.companyId === companyId);
    // Deduplicate by id
    const seen = new Set<string>();
    return filtered.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  };

  // The product picker shows the invoice company's products, plus any product
  // already on the invoice so editing old orders never loses a line.
  const rowProductOptions = useMemo(() => {
    const selected = new Set(itemRows.map((row) => row.productId).filter(Boolean));
    const seen = new Set<string>();
    return products
      .filter((product) => product.companyId === form.companyId || selected.has(product.id))
      .filter((product) => {
        if (seen.has(product.id)) return false;
        seen.add(product.id);
        return true;
      })
      // Name alone left two «307» rows looking identical in the picker. The
      // kind and the price the customer would pay tell them apart.
      .map((product) => {
        const kind = product.productType === "SPARE_PART" ? t("ui.sparePart") : t("ui.machine");
        const price = getProductTierPrice(product, "newCustomer");
        return {
          value: product.id,
          label: t("ui.p1P2P3_3", { p1: product.name, p2: kind, p3: price > 0 ? t("ui.p1Egp_6", { p1: formatNumberAr(price) }) : "" }),
        };
      });
  }, [products, form.companyId, itemRows]);

  // Every order that matches the filter, not the page on screen.
  const exportSales = async () => {
    const all: typeof orders = [];
    for (let p = 1; ; p += 1) {
      const query = new URLSearchParams({ page: String(p), pageSize: "200" });
      if (customerFilter) query.set("customer", customerFilter);
      if (paymentFilter) query.set("paymentStatus", paymentFilter);
      if (typeFilter) query.set("orderType", typeFilter);
      if (companyFilter) query.set("company", companyFilter);
      if (dateFrom) query.set("from", dateFrom);
      if (dateTo) query.set("to", dateTo);
      if (search.trim()) query.set("q", search.trim());
      const res = await fetch(`/api/sales?${query.toString()}`, { cache: "no-store" });
      if (!res.ok) break;
      const body = await res.json().catch(() => null);
      const rows = Array.isArray(body?.orders) ? body.orders : [];
      all.push(...rows);
      if (rows.length === 0 || all.length >= Number(body?.total ?? all.length)) break;
    }
    return {
    headers: [
      t("sales.orderNumber"),
      t("common.company"),
      t("sales.customer"),
      t("sales.orderType"),
      t("sales.category"),
      t("sales.total"),
      t("sales.discount"),
      t("sales.tradeInDiscount"),
      t("sales.taxAmount"),
      t("sales.netTotal"),
      t("sales.paid"),
      t("ui.salesReturns"),
      t("sales.remainingAmount"),
      t("sales.paymentMethod"),
      t("sales.paymentStatus"),
      t("common.date"),
    ],
    rows: all.map((order) => {
      const tradeIn = Number(order.tradeInTotal) || 0;
      const total = Number(order.total) || 0;
      const taxRate = Number(order.taxRate) || 0;
      // total already carries tax at the stored rate; show the tax part and the
      // net after the trade-in so the file matches the invoice summary.
      const tax = taxRate > 0 ? Math.round(((total * taxRate) / (100 + taxRate)) * 100) / 100 : 0;
      const net = Math.max(0, total - tradeIn);
      const paid = Number(order.paidAmount ?? (order.paymentMethod === "CASH" ? net : 0));
      const remaining = salesInvoiceRemaining(net, paid, order.approvedReturnTotal);
      return [
        salesOrderReference(order),
        order.company?.name || companies.find((c) => c.id === order.companyId)?.name || "",
        order.customer.name,
        ORDER_TYPE_LABELS(t)[order.orderType] || order.orderType,
        order.salesCategory?.name || "",
        String(total),
        String(order.discount),
        String(tradeIn),
        String(tax),
        String(net),
        String(paid),
        String(order.approvedReturnTotal ?? 0),
        String(remaining),
        PAYMENT_METHOD_LABELS(t)[order.paymentMethod] || order.paymentMethod,
        PAYMENT_STATUS_LABELS(t)[order.paymentStatus] || order.paymentStatus,
        formatEgyptDateISO(order.orderDate || order.createdAt),
      ];
    }),
    };
  };

  /**
   * One page of customers for the picker, searched on the server and scoped to
   * the invoice's company. What comes back is merged into `customers`, which is
   * how the selected row's balance is still available for the credit notice.
   */
  const searchCustomers = useCallback(
    async (query: string, companyId?: string) => {
      const params = new URLSearchParams({ fields: "id,name", limit: "50" });
      if (query.trim()) params.set("q", query.trim());
      if (companyId) params.set("company", companyId);
      const res = await fetch(`/api/customers?${params.toString()}`, { cache: "no-store" });
      // A failed search used to answer with an empty list, which the picker drew
      // as «no matches»: the reader typed a customer's name into a dead box and
      // was told the customer does not exist. Say the list could not be loaded.
      if (!res.ok) throw new Error("CUSTOMERS_UNAVAILABLE");
      const rows = await res.json().catch(() => null);
      if (!Array.isArray(rows)) throw new Error("CUSTOMERS_UNAVAILABLE");
      setCustomers((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        for (const row of rows as { id: string; name: string }[]) byId.set(row.id, { ...byId.get(row.id), ...row } as (typeof current)[number]);
        return [...byId.values()];
      });
      return (rows as { id: string; name: string }[]).map((row) => ({ value: row.id, label: row.name }));
    },
    [],
  );

  /**
   * The picker only knows a name. The credit notice above the form needs the
   * customer's remaining balance, so it is read for the one customer the user
   * picked instead of for the whole table.
   */
  const loadCustomerBalance = useCallback(async (customerId: string) => {
    if (!customerId) return;
    const res = await fetch(`/api/customers/${customerId}`, { cache: "no-store" });
    if (!res.ok) return;
    const row = (await res.json().catch(() => null)) as
      | { id?: string; name?: string; remainingDebt?: number | null }
      | null;
    if (!row?.id) return;
    setCustomers((current) => {
      const byId = new Map(current.map((entry) => [entry.id, entry]));
      const existing = byId.get(row.id!);
      byId.set(row.id!, {
        ...(existing ?? ({ id: row.id!, name: row.name ?? "" } as (typeof current)[number])),
        remainingDebt: row.remainingDebt ?? 0,
      } as (typeof current)[number]);
      return [...byId.values()];
    });
  }, []);

  // The two lists the dialogs need and the table does not. Loaded on first use,
  // then kept: the dialog opens instantly the second time.
  const dialogsOpen = showForm || showInterForm;
  useEffect(() => {
    if (!dialogsOpen) return;
    let cancelled = false;
    if (engineers.length === 0) {
      fetch("/api/engineers/options", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : []))
        .then((rows) => {
          if (!cancelled && Array.isArray(rows)) setEngineers(rows);
        })
        .catch(() => undefined);
    }
    if (treasuries.length === 0) {
      fetch("/api/treasury?includeShared=true", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : []))
        .then((rows) => {
          if (!cancelled && Array.isArray(rows)) setTreasuries(rows);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [dialogsOpen, engineers.length, treasuries.length]);

  const fetchData = async () => {
    try {
      // Only what the list itself renders. The customers are searched by the
      // picker (225 KB for 2,507 rows went into a dropdown that shows one name),
      // and the engineers and the treasuries are read when a dialog that needs
      // them opens: the table never shows either, and all three were part of the
      // eight requests the screen waited on before it could paint.
      const [sRes, coRes, inventoryRes, catRes, vatRes] = await Promise.all([
        fetch(customerFilter ? `/api/sales?customer=${encodeURIComponent(customerFilter)}` : "/api/sales", { cache: "no-store" }),
        fetch("/api/companies", { cache: "no-store" }),
        // Stock figures only: the screen reads productId, quantity and the
        // warehouse's company, and nothing else from these rows.
        fetch("/api/inventory?catalog=true&compactStock=1", { cache: "no-store" }),
        fetch("/api/sales-categories", { cache: "no-store" }),
        fetch("/api/settings/vat", { cache: "no-store" }),
      ]);
      if (!sRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await sRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }
      const ordersData = await sRes.json();
      const companiesData = await coRes.json();
      const inventoryData = await inventoryRes.json().catch(() => ({}));
      const catsData = await catRes.json().catch(() => []);
      const vatData = await vatRes.json().catch(() => ({}));
      if (typeof vatData?.defaultVatRate === "number" && Number.isFinite(vatData.defaultVatRate)) {
        setDefaultVatRate(vatData.defaultVatRate);
      }
      setOrders(Array.isArray(ordersData) ? ordersData : []);
      // `customers` is no longer filled from the page load: it only holds the
      // rows the picker has actually seen, merged as its searches come back.
      setCompanies(Array.isArray(companiesData) ? companiesData : []);
      setSalesCategories(Array.isArray(catsData) ? catsData : []);
      const catalogProducts = Array.isArray(inventoryData.products) ? inventoryData.products : [];
      setProducts(catalogProducts);
      const perCompanyStock: Record<string, Record<string, number>> = {};
      const allWarehousesStock: Record<string, number> = {};
      const byWarehouse: Record<string, Record<string, number>> = {};
      for (const entry of Array.isArray(inventoryData.inventory) ? inventoryData.inventory : []) {
        allWarehousesStock[entry.productId] = (allWarehousesStock[entry.productId] ?? 0) + Number(entry.quantity || 0);
        const entryWarehouseId = entry.warehouse?.id;
        if (entryWarehouseId) {
          byWarehouse[entryWarehouseId] = byWarehouse[entryWarehouseId] ?? {};
          byWarehouse[entryWarehouseId][entry.productId] =
            (byWarehouse[entryWarehouseId][entry.productId] ?? 0) + Number(entry.quantity || 0);
        }
        if (entry.warehouse && entry.warehouse.isMain === false) continue;
        const companyId = entry.warehouse?.companyId;
        if (!companyId) continue;
        perCompanyStock[companyId] = perCompanyStock[companyId] ?? {};
        perCompanyStock[companyId][entry.productId] = (perCompanyStock[companyId][entry.productId] ?? 0) + Number(entry.quantity || 0);
      }
      setInventoryByProductPerCompany(perCompanyStock);
      setStockByWarehouse(byWarehouse);
      setTotalStockByProduct(allWarehousesStock);
      setInventoryReady(true);
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  // Same as the purchases list: the table has its own request, so a refresh
  // has to re-run both the pickers' bootstrap and the list itself, or a saved
  // invoice and the «تحديث» button leave the table as it was.
  const refreshPage = useCallback(async () => {
    await Promise.all([fetchData(), loadOrders()]);
  }, [fetchData, loadOrders]);

  const { refresh, refreshing } = useAutoRefresh(refreshPage, ["sales", "products", "inventory", "customers", "companies", "trade-ins"]);

  useEffect(() => { fetchData(); }, []);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  const defaultTier = COMPANY_ORDER_TIERS[form.companyId] || "newCustomer";
  // The stores this invoice can ship from. The list follows the chosen company,
  // and a line that has not picked one yet follows the company's main store.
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

  const makeBlankItemRow = (priceTier: string): ItemRow => makeSalesItemRow(priceTier);

  const addItemRow = () => {
    // A new line follows the tier of the invoice's last priced line, so adding
    // an item to an existing sale keeps the same pricing instead of resetting
    // to "new customer". The update reads the list React holds: adding twice
    // against the same render used to drop the first line.
    pendingRowFocus.current = itemRows.length;
    setItemRows((rows) => {
      const lastTier = [...rows].reverse().find((row) => row.productId)?.priceTier;
      const tier = lastTier && lastTier !== "custom" ? lastTier : defaultTier;
      return appendItemRow(rows, tier);
    });
  };

  const updateTradeInRow = (index: number, patch: Partial<TradeInRow>) =>
    setTradeInRows((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const addTradeInRow = () => setTradeInRows((rows) => [...rows, makeBlankTradeInRow()]);

  // Scroll the line the user just added into view and focus its product picker.
  useEffect(() => {
    const index = pendingRowFocus.current;
    if (index === null) return;
    pendingRowFocus.current = null;
    const rowEl = itemRowsRef.current?.querySelector<HTMLElement>(`[data-sales-item-row="${index}"]`);
    rowEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    rowEl?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  }, [itemRows.length]);

  const updateItemRow = (index: number, next: Partial<ItemRow>) => {
    setItemRows((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const merged = { ...row, ...next };
      const productChanged = next.productId !== undefined && next.productId !== row.productId;
      const tierChanged = next.priceTier !== undefined && next.priceTier !== row.priceTier;
      const priceProvided = next.unitPrice !== undefined;
      // auto-fill price only when product or tier changes — never while typing price/qty
      if ((productChanged || tierChanged) && merged.productId && !priceProvided) {
        const selectedProduct = products.find((product) => product.id === merged.productId);
        if (selectedProduct) {
          if (merged.priceTier === "custom") {
            // A free price is the reader's: only a newly picked product suggests
            // one, and nothing is written when the product carries no price.
            if (productChanged) {
              const suggested = linePriceFor(selectedProduct, merged.priceTier);
              if (suggested.price !== null) merged.unitPrice = String(suggested.price);
            }
          } else {
            // The chosen tier may never have been priced: take the price the
            // product does have and say which tier that is. When the product has
            // no price at all, the box is emptied instead of showing 0 — a zero
            // looks like a price, and the invoice then reads as a real sale.
            const resolved = linePriceFor(selectedProduct, merged.priceTier || "newCustomer");
            merged.unitPrice = resolved.price === null ? "" : String(resolved.price);
            merged.priceTier = resolved.tier;
          }
        }
      }
      return merged;
    }));
    if (next.productId) loadPriceHistory([next.productId], form.companyId);
  };

  const loadPriceHistory = (productIds: string[], companyId: string) => {
    const missing = productIds.filter((id) => id && !priceHistory[id]);
    if (missing.length === 0) return;
    setPriceHistoryLoading((prev) => {
      const next = { ...prev };
      for (const id of missing) next[id] = true;
      return next;
    });
    fetch("/api/products/price-history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, productIds: missing }),
    })
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (data?.prices) setPriceHistory((prev) => ({ ...prev, ...data.prices }));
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

  const openEdit = (order: SalesOrder) => {
    // The picker searches on the server, so the invoice's own customer is not in
    // the list yet: without this the edit dialog shows «اختر العميل» even though
    // the invoice belongs to someone.
    if (order.customerId) {
      const id = order.customerId;
      const name = order.customer?.name ?? "";
      setCustomers((current) =>
        current.some((row) => row.id === id)
          ? current
          : [...current, { id, name } as (typeof current)[number]]
      );
    }
    const kind = orderKind(order);
    if (kind === "inter") {
      const inter = order;
      const fromCompanyId = inter.interCompanyFromCompanyId || "";
      const toCompanyId = inter.interCompanyToCompanyId || order.companyId;
      const tier = COMPANY_ORDER_TIERS[toCompanyId] || "sectori";
      setEditingId(order.id);
      setInterForm({
        fromCompanyId,
        toCompanyId,
        customerId: order.customerId,
        engineerId: order.engineerId || "",
        categoryId: order.salesCategory?.id || order.categoryId || "",
        orderType: order.orderType,
        paymentMethod: order.paymentMethod,
        internalPaymentMethod: inter.internalPaymentMethod || "CREDIT",
        paidAmount: String(order.paidAmount),
        internalPaidAmount: String(inter.internalPaidAmount ?? ""),
        isTaxInvoice: order.taxRate > 0,
        taxRate: String(order.taxRate),
        discount: String(order.discount),
        notes: order.notes || "",
        fromTreasuryId: inter.interCompanyFromTreasuryId || "",
        toTreasuryId: inter.interCompanyToTreasuryId || "",
        // The invoice does not store which store moved the goods, so an edit
        // starts from the main stores — the same behaviour it had before the
        // pickers existed. The picker is a create-time choice.
        fromWarehouseId: "",
        toWarehouseId: "",
      });
      setInterRows(
        order.items.length > 0
          ? order.items.map((item) => {
              const product = products.find((p) => p.id === item.productId);
              const internalPrice = product ? getProductTierPrice(product, tier) : 0;
              const costPrice = product?.purchasePrice || 0;
              return {
                rowId: nextRowId(),
                productId: item.productId,
                quantity: String(item.quantity),
                internalPrice: String(internalPrice),
                customerPrice: String(item.unitPrice),
                costPrice: String(costPrice || ""),
              };
            })
          : [{ rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" }]
      );
      setShowInterForm(true);
      return;
    }
    setEditingId(order.id);
    const hasTradeIn = kind === "tradeIn";
    setFormMode(hasTradeIn ? "tradeIn" : "regular");
    setForm({
      companyId: order.companyId,
      customerId: order.customerId,
      engineerId: order.engineerId || "",
      categoryId: order.salesCategory?.id || order.categoryId || "",
      orderType: order.orderType,
      paymentMethod: order.paymentMethod,
      isTaxInvoice: order.taxRate > 0,
      discount: String(order.discount),
      discountType: order.discountType,
      taxRate: String(order.taxRate),
      notes: order.notes || "",
      paidAmount: String(order.paidAmount ?? ""),
      // Keep the cash where it landed: an edit reverses the old receipt and
      // posts a new one, so an empty picker would move the money elsewhere.
      treasuryId: order.treasuryId || "",
    });
    setItemRows(
      order.items.length > 0
        ? order.items.map((item) => {
            const product = products.find((p) => p.id === item.productId);
            return {
              rowId: nextRowId(),
              productId: item.productId,
              quantity: String(item.quantity),
              unitPrice: String(item.unitPrice),
              discount: String(item.discount),
              priceTier: matchPriceTier(product, item.unitPrice),
              // Keep the invoice's own store on an edit: reposting it to the
              // main warehouse would move the goods between stores silently.
              warehouseId: (item as { warehouseId?: string | null }).warehouseId ?? "",
            };
          })
        : [makeBlankItemRow(COMPANY_ORDER_TIERS[order.companyId] || "newCustomer")]
    );
    loadPriceHistory(
      order.items.map((item) => item.productId),
      order.companyId
    );
    if (hasTradeIn) {
      const restored: TradeInRow[] = (order.tradeInItems || []).map((line) => ({
        rowId: nextRowId(),
        productId: line.product?.id || "",
        name: line.product?.name || "",
        brand: line.product?.brand || "",
        condition: line.product?.condition || "",
        quantity: String(line.quantity || 1),
        value: String(line.unitValue ?? 0),
        serialNumber: line.serialNumber || line.product?.description?.replace("S/N: ", "") || "",
        notes: "",
      }));
      // Invoices created before order-level lines stored one returned item on
      // the received line — still editable after the upgrade.
      if (restored.length === 0) {
        for (const item of order.items.filter((it) => it.tradeInProduct)) {
          const tip = item.tradeInProduct!;
          restored.push({
            rowId: nextRowId(),
            productId: tip.id || "",
            name: tip.name || "",
            brand: tip.brand || "",
            condition: tip.condition || "",
            quantity: "1",
            value: String(item.tradeInValue || 0),
            serialNumber: tip.description?.replace("S/N: ", "") || "",
            notes: "",
          });
        }
      }
      setTradeInRows(restored.length > 0 ? restored : [makeBlankTradeInRow()]);
    } else {
      setTradeInRows([makeBlankTradeInRow()]);
    }
    setShowForm(true);
  };

  /**
   * Ask the user to accept a negative balance before the sale is written.
   *
   * Returns true when they confirm. The wording states the three numbers that
   * matter — requested, available, and the balance that results — so the
   * decision is informed rather than a bare OK.
   */
  const [deleteTarget, setDeleteTarget] = useState<SalesOrder | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const confirmNegativeStock = async (data: unknown) => {
    const shortfalls = (data as { shortfalls?: StockShortfallView[] } | null)?.shortfalls;
    if (!Array.isArray(shortfalls) || shortfalls.length === 0) return false;
    const lines = shortfalls
      .map((s) =>
        fill(t("sales.negativeStockLine"), {
          product: s.productName,
          requested: s.requested,
          available: s.available,
          resulting: s.resultingBalance,
        })
      )
      .join("\n");
    return confirmAction({
      title: t("sales.negativeStockTitle"),
      message: lines,
      confirmLabel: t("sales.negativeStockContinue"),
    });
  };

  /** Toast when the server reports the sale left items below zero. */
  const reportAcceptedDeficit = (data: unknown) => {
    const accepted = (data as { negativeStockShortfalls?: StockShortfallView[] } | null)?.negativeStockShortfalls;
    if (Array.isArray(accepted) && accepted.length > 0) {
      toastInfo(
        fill(t("sales.negativeStockCommitted"), {
          count: accepted.length,
          products: accepted.map((s) => `${s.productName} (${s.resultingBalance})`).join(t("ui.listSeparator")),
        })
      );
    }
  };

  /** Puts the cursor in the field a row error is about, and marks it. */
  const focusRowField = (index: number, field: "product" | "quantity" | "unitPrice") => {
    requestAnimationFrame(() => {
      const scope = document.querySelector<HTMLElement>(`[data-line="${index}"][data-field="${field}"]`);
      if (!scope) return;
      const control = scope.matches("input,select,textarea")
        ? scope
        : scope.querySelector<HTMLElement>("input,select,textarea,button");
      if (!control) return;
      control.setAttribute("aria-invalid", "true");
      control.focus();
    });
  };

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setQtyErrors({});
    setRowErrors({});
    setFormFieldErrors({});
    // Empty leftover rows are ignored, but a half-filled line must be fixed
    // rather than silently dropped from the saved invoice.
    const completeRows: ItemRow[] = [];
    for (let index = 0; index < itemRows.length; index++) {
      const row = itemRows[index];
      if (!row.productId && !row.quantity.trim() && !row.unitPrice.trim() && !row.discount.trim()) continue;
      if (!row.quantity.trim()) {
        setQtyErrors({ [index]: `سطر ${index + 1}: «الكمية» مطلوبة — اكتب عدد أكبر من صفر.` });
        focusRowField(index, "quantity");
        return;
      }
      const quantity = Number(row.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        setQtyErrors({ [index]: `سطر ${index + 1}: «الكمية» لازم تكون عدد صحيح أكبر من صفر.` });
        focusRowField(index, "quantity");
        return;
      }
      const unitPrice = Number(row.unitPrice);
      // The refusal names the field that is missing, not the row number alone:
      // «سطر غير مكتمل — راجع البيانات 1» left the reader guessing which of six
      // controls was empty. Each branch says the field, marks it and focuses it.
      if (!row.productId) {
        setRowErrors({ [index]: `سطر ${index + 1}: «الصنف» مطلوب — اختر الصنف من القائمة.` });
        focusRowField(index, "product");
        return;
      }
      if (row.unitPrice.trim() === "") {
        setRowErrors({ [index]: `سطر ${index + 1}: «سعر الوحدة» مطلوب — اكتب السعر أو اختر فئة سعر.` });
        focusRowField(index, "unitPrice");
        return;
      }
      if (!Number.isFinite(unitPrice)) {
        setRowErrors({ [index]: `سطر ${index + 1}: «سعر الوحدة» مش رقم — اكتب رقم بدون حروف أو فواصل.` });
        focusRowField(index, "unitPrice");
        return;
      }
      if (unitPrice < 0) {
        setRowErrors({ [index]: `سطر ${index + 1}: «سعر الوحدة» مايصحّش يكون بالسالب — أقل قيمة 0.` });
        focusRowField(index, "unitPrice");
        return;
      }
      completeRows.push(row);
    }
    if (!completeRows.length) {
      // The invoice dialog, not the trade-in list: the message says what this
      // screen is missing instead of pointing at «الأصناف المستبدلة».
      setFormFieldErrors({ items: t("ui.addAtLeastOneInvoiceItem") });
      return;
    }
    const items = completeRows.map((row) => ({
      productId: row.productId,
      quantity: Number(row.quantity),
      unitPrice: Number(row.unitPrice),
      discount: Number(row.discount) || 0,
      priceTier: row.priceTier,
      // Absent means the company's main warehouse, which is what the server
      // falls back to — so an untouched row keeps the old behaviour.
      warehouseId: row.warehouseId || undefined,
    }));
    // A discount bigger than the lines is refused here, before anything is
    // sent: the soft «الإجمالي صفر — متابعة؟» warning must not be the only thing
    // between a typo and a saved zero invoice.
    if (liveSalesTotals.discountTooLarge) {
      setFormFieldErrors({
        discount:
          form.discountType === "PERCENTAGE"
            ? t("ui.discountPercentTooHigh", { p1: formatNumberAr(liveSalesTotals.discountValue) })
            : t("ui.discountExceedsTotal", {
                p1: formatNumberAr(liveSalesTotals.discountValue),
                p2: formatNumberAr(liveSalesTotals.subtotal),
              }),
      });
      return;
    }

    // A zero price is a decision, and it is asked exactly once: the answer
    // travels to the API as confirmZeroPrice so the server does not ask the
    // same question again with a second dialog.
    let zeroPriceAccepted = false;
    if (items.some((it) => it.unitPrice === 0) || liveSalesTotals.total === 0) {
      const proceed = await confirmAction({
        title: t("ui.warningAnInvoiceWorthZero"),
        message: t("ui.someLinesArePricedAt"),
        confirmLabel: t("ui.continueAndSave"),
      });
      if (!proceed) {
        toastInfo(t("common.cancelledNotice"));
        return;
      }
      zeroPriceAccepted = true;
    }

    // Returned items are independent lines: any number of them can be swapped
    // for any number of received lines above.
    const tradeIns: { productId?: string; name: string; brand?: string; condition?: string; quantity: number; value: number; serialNumber?: string; notes?: string }[] = [];
    if (formMode === "tradeIn") {
      for (let index = 0; index < tradeInRows.length; index++) {
        const row = tradeInRows[index];
        if (!row.productId && !row.name.trim() && !row.value.trim() && row.quantity === "1") continue;
        const quantity = Number(row.quantity);
        const value = Number(row.value);
        if ((!row.productId && !row.name.trim()) || !Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(value) || value < 0) {
          setFormFieldErrors({ tradeIn: t("ui.theTradeInItemS", { p1: index + 1 }) });
          return;
        }
        tradeIns.push({
          productId: row.productId || undefined,
          name: row.name.trim(),
          brand: row.brand.trim() || undefined,
          condition: row.condition || undefined,
          quantity,
          value,
          serialNumber: row.serialNumber.trim() || undefined,
          notes: row.notes.trim() || undefined,
        });
      }
      if (tradeIns.length === 0) {
        setFormFieldErrors({ tradeIn: t("ui.addAtLeastOneItem") });
        return;
      }
    }

    // Cash has to say which box it went into before the invoice is saved: the
    // server can fall back to the default treasury, but the accountant cannot
    // reconcile a branch or a bank account from a silent fallback.
    const cashComingIn = form.paymentMethod === "CASH" || (parseFloat(form.paidAmount) || 0) > 0;
    if (formMode !== "tradeIn" && cashComingIn && !form.treasuryId) {
      // The rule is conditional, so the sentence states the condition: the
      // treasury is required *because* the payment is cash.
      setFormFieldErrors({ treasury: "الدفع نقدي — اختر الخزينة اللي هيتحصّل فيها المبلغ قبل الحفظ." });
      requestAnimationFrame(() => document.getElementById("treasury_2")?.focus());
      return;
    }

    // The type follows the products. A spare part can no longer be saved as a
    // machine sale because the select was left on its default value.
    const productTypes = new Set(
      items
        .map((item) => products.find((product) => product.id === item.productId)?.productType)
        .filter((type): type is "MACHINE" | "SPARE_PART" => type === "MACHINE" || type === "SPARE_PART"),
    );
    const effectiveOrderType =
      productTypes.size === 1 ? (productTypes.has("SPARE_PART") ? "SPARE_PART_SALE" : "MACHINE_SALE") : form.orderType;

    // The user has just answered the zero-price question. Refusing here would
    // turn that "متابعة الحفظ" into a dead button, so the answer is what decides.
    const safeTaxRate = resolveTaxRate(form.isTaxInvoice, form.taxRate, defaultVatRate);
    const payload = {
      ...form,
      // One id per invoice attempt: if the save is sent twice (double click, a
      // retried request), the server answers with the invoice it already made
      // instead of taking the stock and the debt again.
      ...(editingId ? {} : { clientRequestId: saleClientRequestId.current || (saleClientRequestId.current = newSaleRequestId()) }),
      orderType: effectiveOrderType,
      engineerId: form.engineerId || undefined,
      discount: parseFloat(form.discount) || 0,
      taxRate: safeTaxRate,
      paidAmount: form.paymentMethod === "CASH" ? 0 : (parseFloat(form.paidAmount) || 0),
      orderDate: new Date().toISOString(),
      items,
      ...(zeroPriceAccepted ? { confirmZeroPrice: true } : {}),
      ...(allowNegativeStockRef.current ? { allowNegativeStock: true } : {}),
      ...(formMode === "tradeIn" && { tradeIns }),
    };
    // A new invoice is shown with what it changes — the customer's debt and the
    // shelf each line comes off — before it is saved. An edit keeps its path.
    if (!editingId && !confirmedSalePayload.current) {
      pendingSalePayload.current = payload;
      setImpactPreview(null);
      setImpactError(null);
      setImpactShortfalls([]);
      setImpactLoading(true);
      try {
        const res = await fetch("/api/sales/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const previewData = await res.json().catch(() => null);
        if (!res.ok) {
          // The preview runs the same stock check as the save, so a short sale
          // comes back here as the question. Printing it inside the preview card
          // left it under a confirm button that cannot be pressed (the card has
          // no preview to confirm). Ask it on its own, answer it, then save.
          if ((previewData as { code?: string } | null)?.code === STOCK_CONFIRM_REQUIRED) {
            const shortfalls = (previewData as { shortfalls?: StockShortfallView[] } | null)?.shortfalls;
            if (Array.isArray(shortfalls) && shortfalls.length > 0) {
              setImpactPreview(null);
              setImpactError(null);
              setImpactShortfalls(shortfalls);
              return;
            }
            // A refusal with no line to show is still an answer: say it.
            setImpactError(
              apiErrorMessage(previewData as { code?: string; error?: string }, t) || t("sales.negativeStockNotAllowed"),
            );
            return;
          }
          setImpactError(apiErrorMessage(previewData as { code?: string; error?: string }, t));
          return;
        }
        setImpactShortfalls([]);
        setImpactPreview(previewData as ImpactPreview);
      } catch {
        setImpactError(t("common.connectionError"));
      } finally {
        setImpactLoading(false);
      }
      return;
    }

    setSaving(true);
    // The button must come back whatever happens: a 409 the screen does not
    // know how to ask about, a dropped connection, or a thrown helper used to
    // leave «جارٍ الحفظ...» spinning with the invoice never saved (B10).
    try {
      await submitSale(confirmedSalePayload.current ?? payload, false);
    } catch {
      toastError(t("common.connectionError"));
    } finally {
      setSaving(false);
      setImpactBusy(false);
      confirmedSalePayload.current = null;
      allowNegativeStockRef.current = false;
    }
  };

  /**
   * POST/PUT a sales invoice, replaying it once if the server asks the user to
   * accept a negative stock balance.
   *
   * `confirmed` guards against a loop: the replay carries allowNegativeStock, so
   * if the server still asks (the policy changed mid-flight, say) the second
   * answer is shown as an error instead of asking again.
   */
  const submitSale = async (payload: Record<string, unknown>, confirmed: boolean) => {
    const wasEditing = Boolean(editingId);
    const response = await fetch(editingId ? `/api/sales/${editingId}` : "/api/sales", {
      method: editingId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (!confirmed && data?.code === STOCK_CONFIRM_REQUIRED) {
        // Nothing is being saved while the question is on screen: the save button
        // was disabled for the request that has already come back, and a question
        // over a dead button is a question the user cannot answer.
        setSaving(false);
        if (await confirmNegativeStock(data)) {
          setSaving(true);
          await submitSale({ ...payload, allowNegativeStock: true }, true);
          return;
        }
        // Declined: a statement, not the same question again.
        toastError(t("sales.negativeStockNotAllowed"));
        return;
      }
      // A line priced at zero is a decision, not a mistake the form can catch:
      // ask once, then send the confirmation the API expects.
      if (
        !confirmed &&
        data?.code === "ZERO_PRICE_CONFIRMATION_REQUIRED" &&
        (await confirmAction({
          message: t("ui.p1OfThemArePriced", { p1: data?.zeroPriceLines ?? t("ui.line") }),
          confirmLabel: t("common.save"),
        }))
      ) {
        await submitSale({ ...payload, confirmZeroPrice: true }, true);
        return;
      }
      // A route that names a field puts its refusal under that field; a toast
      // over a form that still looks filled in tells nobody what to correct.
      const named = fieldErrorsFrom(data);
      const namedKey = Object.keys(named)[0];
      if (namedKey) {
        setFormFieldErrors({ [namedKey]: named[namedKey] });
        setSaving(false);
        return;
      }
      toastError(apiErrorMessage(data, t));
      setSaving(false);
      return;
    }
    setForm({ companyId: "", customerId: "", engineerId: "", categoryId: "", orderType: "MACHINE_SALE", paymentMethod: "CASH", isTaxInvoice: false, discount: "", discountType: "FIXED", taxRate: "0", notes: "", paidAmount: "", treasuryId: "" });
    setItemRows([makeBlankItemRow("newCustomer")]);
    setTradeInRows([makeBlankTradeInRow()]);
    setEditingId(null);
    setFormMode("regular");
    setSaving(false);
    setShowForm(false);
    saleClientRequestId.current = "";
    setPriceHistory({});
    setPriceHistoryLoading({});
    await fetchData();
    notifyDataChanged(["sales", "products", "inventory", "customers", "companies", "trade-ins", "notifications"]);
    // Say where it went: the dialog closes and the list refreshes, so the user
    // needs the reference of the document he just created, not a bare "saved".
    const savedRef = data?.invoiceNumber || data?.order?.invoiceNumber || data?.orderNumber || data?.order?.orderNumber || (typeof data?.id === "string" ? displayOrderReference(data.id, "SO") : "");
    toastSuccess(successMessage({ action: wasEditing ? "updated" : "saved", entity: "فاتورة بيع", reference: savedRef, locale }));
    reportAcceptedDeficit(data);
  };

  // The dialog names the invoice, its lines, the stock that comes back, the
  // receipts that are reversed and the cash that leaves the treasury — and asks
  // why. «سيتم الحذف» alone leaves the accountant guessing about the money.
  const handleDelete = (order: SalesOrder) => {
    setDeleteTarget(order);
  };

  const deleteOrder = async (reason: string) => {
    const order = deleteTarget;
    if (!order) return;
    const id = order.id;
    const ref = salesOrderReference(order);
    const customerName = order.customer?.name ?? "";
    // A credit invoice that has money collected on it is still one action: the
    // confirmation says what will happen to that money, and the delete reverses
    // the receipts, the treasury, the stock and the entry together. Sending the
    // user to reverse the receipt first was a two-step delete that ended in a
    // silent 409.
    setDeleteBusy(true);
    setDeleteError(null);
    let res: Response;
    let data: { code?: string; error?: string } | null = null;
    try {
      res = await fetch(order.isIntercompany ? `/api/sales/intercompany/${id}` : `/api/sales/${id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmReverseCollections: true, reason }),
      });
      data = await res.json().catch(() => null);
    } catch {
      // No answer at all: the invoice was not deleted, and saying nothing left
      // the accountant clicking a button that quietly did nothing.
      setDeleteError(noAnswerMessage(t("ui.confirmDeletingSalesInvoiceP1", { p1: ref }), t));
      setDeleteBusy(false);
      return;
    }
    if (!res.ok) { setDeleteError(apiErrorMessage(data, t)); setDeleteBusy(false); return; }
    setDeleteTarget(null);
    setDeleteBusy(false);
    setOrders((prev) => prev.filter((o) => o.id !== id));
    setViewingOrder((prev) => (prev?.id === id ? null : prev));
    setPriceHistory({});
    setPriceHistoryLoading({});
    await fetchData();
    notifyDataChanged(["sales", "products", "inventory", "customers", "companies", "notifications"]);
    // `ref` is the invoice number the confirm dialog named. The old message built
    // a reference out of the record id (SO-VGP7YPAO), which is not the document
    // number and reads as a wrong one.
    toastSuccess(successMessage({ action: "deleted", entity: "فاتورة بيع", reference: ref, locale }));
  };

  const updateInterRow = (index: number, next: Partial<InterItemRow>) => {
    setInterRows((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const merged = { ...row, ...next };
      const productChanged = next.productId !== undefined && next.productId !== row.productId;
      if (merged.productId) {
        const product = products.find((p) => p.id === merged.productId);
        const targetCompanyId = interForm.toCompanyId;
        const targetTier = COMPANY_ORDER_TIERS[targetCompanyId] || "sectori";
        if (productChanged && targetCompanyId && product) {
          merged.internalPrice = String(getProductTierPrice(product, targetTier));
        }
        if (product) {
          if (productChanged) {
            merged.customerPrice = String(getProductTierPrice(product, "newCustomer"));
            merged.costPrice = product.purchasePrice ? String(product.purchasePrice) : "";
          } else {
            merged.customerPrice = merged.customerPrice || String(getProductTierPrice(product, "newCustomer"));
            if (!merged.costPrice && product.purchasePrice) merged.costPrice = String(product.purchasePrice);
          }
        }
      }
      return merged;
    }));
  };

  // The stores each named company can move stock through. Read per company,
  // because a group-level user can sell out of a company the page itself does
  // not belong to.
  useEffect(() => {
    const ids = [interForm.fromCompanyId, interForm.toCompanyId].filter(Boolean);
    if (ids.length === 0) {
      setInterWarehouses([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      ids.map((companyId) =>
        fetch(`/api/warehouses?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" })
          .then((res) => (res.ok ? res.json() : []))
          .catch(() => []),
      ),
    ).then((lists) => {
      if (cancelled) return;
      const merged = lists.flatMap((list) => (Array.isArray(list) ? list : []));
      const unique = new Map(merged.map((warehouse: { id: string }) => [warehouse.id, warehouse]));
      setInterWarehouses(Array.from(unique.values()) as { id: string; name: string; companyId: string; isMain: boolean }[]);
    });
    return () => {
      cancelled = true;
    };
  }, [interForm.fromCompanyId, interForm.toCompanyId]);

  const handleInterToCompanyChange = (toCompanyId: string) => {
    setInterForm((prev) => ({ ...prev, toCompanyId, toTreasuryId: "" }));
    const targetTier = COMPANY_ORDER_TIERS[toCompanyId] || "sectori";
    setInterRows((current) =>
      current.map((row) => {
        const product = products.find((p) => p.id === row.productId);
        if (!product) return row;
        return { ...row, internalPrice: String(getProductTierPrice(product, targetTier)) };
      })
    );
  };

  const handleInterCreate = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    const items = interRows
      .filter((row) => row.productId && row.quantity)
      .map((row) => ({
        productId: row.productId,
        quantity: Number(row.quantity),
        internalPrice: Number(row.internalPrice) || 0,
        customerPrice: Number(row.customerPrice) || 0,
        costPrice: Number(row.costPrice) || 0,
      }));
    if (!items.length) { toastError(t("errors.INVALID_SALE_ITEMS")); return; }
    if (items.some((item) => item.internalPrice <= 0)) {
      toastError(t("ui.theInternalPurchasePriceMust"));
      return;
    }
    if (!interForm.fromCompanyId || !interForm.toCompanyId || !interForm.customerId) {
      toastError(t("errors.INTERCOMPANY_FIELDS_REQUIRED"));
      return;
    }
    const safeTaxRate = resolveTaxRate(interForm.isTaxInvoice, interForm.taxRate, defaultVatRate);
    setSavingInter(true);
    try {
      await submitInterSale({
      ...interForm,
      discount: parseFloat(interForm.discount) || 0,
      paidAmount: parseFloat(interForm.paidAmount) || 0,
      internalPaidAmount: parseFloat(interForm.internalPaidAmount) || 0,
      taxRate: safeTaxRate,
        items,
      }, false);
    } catch {
      toastError(t("common.connectionError"));
    } finally {
      setSavingInter(false);
    }
  };

  /** Same replay-once contract as submitSale, for the inter-company invoice. */
  const submitInterSale = async (payload: Record<string, unknown>, confirmed: boolean, confirmedTreasury = false) => {
    const response = await fetch(editingId ? `/api/sales/intercompany/${editingId}` : "/api/sales/intercompany", {
      method: editingId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (!confirmed && data?.code === STOCK_CONFIRM_REQUIRED) {
        setSaving(false);
        if (await confirmNegativeStock(data)) {
          setSaving(true);
          await submitInterSale({ ...payload, allowNegativeStock: true }, true, confirmedTreasury);
          return;
        }
        toastError(t("sales.negativeStockNotAllowed"));
        return;
      }
      if (!confirmedTreasury && data?.code === "INTERCOMPANY_TREASURY_INSUFFICIENT") {
        const proceed = await confirmAction({
          title: t("ui.theTreasuryBalanceIsNot"),
          message: data?.error || t("ui.theTreasuryBalanceIsNot_2"),
          confirmLabel: t("ui.continueAndLetTheBalance"),
        });
        if (proceed) {
          await submitInterSale({ ...payload, confirmNegativeTreasury: true }, confirmed, true);
          return;
        }
      }
      toastError(apiErrorMessage(data, t));
      setSavingInter(false);
      return;
    }
    setInterForm(makeBlankInterForm());
    setInterRows([{ rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" }]);
    setEditingId(null);
    setSavingInter(false);
    setShowInterForm(false);
    setPriceHistory({});
    setPriceHistoryLoading({});
    await fetchData();
    notifyDataChanged(["sales", "products", "inventory", "customers", "companies", "notifications"]);
    toastSuccess(t("common.savedSuccessfully"));
    reportAcceptedDeficit(data);
  };

  const filterBanner = customerFilter ? (
    <div className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between">
      <span>{t("ui.showingOneCustomerSInvoices")}</span>
      <button onClick={() => router.replace("/sales")} className="self-start text-xs font-semibold text-sky-700 underline">
        {t("ui.showAllSales")}
      </button>
    </div>
  ) : null;

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${SECTION_THEME.sales.border} ${SECTION_THEME.sales.surface}`}>
        <div>
          <div className="flex items-center gap-2">
            <SectionIcon section="sales" size="sm" />
            <p className="text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">ERP</p>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("sales.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => { void refresh(); setFormMode("regular"); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"><Plus size={16} />{t("sales.addOrder")}</button>
          <button onClick={() => { void refresh(); setFormMode("tradeIn"); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-600"><RotateCcw size={16} />{t("ui.addATradeInInvoice")}</button>
          <button onClick={() => { setEditingId(null); setFormMode("regular"); setInterForm(makeBlankInterForm()); setInterRows([{ rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" }]); setShowInterForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"><ArrowLeftRight size={16} />{t("sales.interCompanySale")}</button>
          <IntentLink href="/sales/categories" className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-100"><Tags size={16} />{t("sales.salesCategories")}</IntentLink>
        </div>
      </div>

      <StatsCards
        section="sales"
        columns={4}
        stats={[
          { label: t("sales.stats.totalOrders"), value: loading ? "…" : formatNumberAr(stats.totalOrders), icon: <Receipt size={18} />, tone: "sky" },
          { label: t("sales.stats.totalValue"), value: loading ? "…" : t("ui.p1Egp", { p1: formatNumberAr(stats.totalValue) }), icon: <Wallet size={18} />, tone: "green" },
          { label: t("sales.stats.paid"), value: loading ? "…" : formatNumberAr(stats.paid), icon: <Receipt size={18} />, tone: "blue" },
          { label: t("sales.stats.unpaid"), value: loading ? "…" : formatNumberAr(stats.unpaid), icon: <Receipt size={18} />, tone: "amber" },
        ]}
      />

      {filterBanner}

      <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); }} title={editingId ? t("ui.editSalesInvoiceP1", { p1: editingRef ? ` — ${editingRef}` : "" }) : formMode === "tradeIn" ? t("ui.addATradeInInvoice") : t("sales.addOrder")} wide>
        <form noValidate onSubmit={handleCreate} className="space-y-5">
          {(() => {
            const isTradeIn = formMode === "tradeIn";
            const kind = isTradeIn ? "tradein" : form.orderType === "SPARE_PART_SALE" ? "spare" : "machine";
            const cfg: Record<string, string> = { machine: "border-blue-200 bg-blue-50 text-blue-700", spare: "border-green-200 bg-green-50 text-green-700", tradein: "border-amber-200 bg-amber-50 text-amber-700" };
            const label = isTradeIn ? t("ui.tradeInInvoice") : form.orderType === "SPARE_PART_SALE" ? t("ui.sparePartSaleInvoice") : t("ui.machineSaleInvoice");
            return (
              <div className={`flex items-center justify-between rounded-xl border px-4 py-3 ${cfg[kind]}`}>
                <span className="text-sm font-bold">{label}</span>
                <span className="text-xs opacity-80">{editingId ? t("ui.edit") : t("ui.addNew")}</span>
              </div>
            );
          })()}
          {formMode === "tradeIn" && (
            <div className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-lg">🔄</span>
                  <div>
                    <p className="text-sm font-bold text-amber-800">{t("ui.tradeInItemsTheOnes")}</p>
                    <p className="text-xs text-amber-700">{t("ui.eachItemWithItsQuantity")}</p>
                  </div>
                </div>
                <button type="button" onClick={addTradeInRow} className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-sm font-semibold text-amber-800 transition hover:bg-amber-100"><Plus size={15} /> {t("ui.addATradeInItem")}</button>
              </div>
              <div className="space-y-2">
                {tradeInRows.map((row, index) => {
                  const lineTotal = (parseFloat(row.quantity) || 0) * (parseFloat(row.value) || 0);
                  return (
                    <div key={row.rowId} data-trade-in-row={index} className="rounded-lg border border-amber-200 bg-white p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-amber-800">{t("ui.tradeInItemP1", { p1: index + 1 })}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-semibold text-slate-700">{t("ui.totalP1Egp", { p1: formatNumberAr(lineTotal) })}</span>
                          {tradeInRows.length > 1 && (
                            <button type="button" onClick={() => setTradeInRows((rows) => removeRowAt(rows, index))} className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100" aria-label={t("ui.deleteTheTradeInItem")}>×</button>
                          )}
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(240px,2fr)_1fr_90px_110px_1fr_1fr]">
                        <SelectWithAdd
                          value={row.productId}
                          onChange={(v) => {
                            const p = products.find((item) => item.id === v);
                            updateTradeInRow(index, {
                              productId: v,
                              name: p?.name || "",
                              brand: p?.brand || row.brand,
                            });
                          }}
                          options={companyProducts(form.companyId).map((p) => ({ value: p.id, label: p.name }))}
                          placeholder={form.companyId ? t("ui.chooseTheTradeInItem") : t("sales.selectCompanyFirstShort")}
                          quickAddTitle={t("ui.addANewTradeIn")}
                          quickAddFields={[
                            { key: "name", label: t("ui.productName"), required: true, colSpan: 2 },
                            {
                              key: "productType",
                              label: t("ui.productType"),
                              type: "select",
                              required: true,
                              options: [
                                { value: "MACHINE", label: t("ui.machine_2") },
                                { value: "SPARE_PART", label: t("ui.sparePart") },
                              ],
                              colSpan: 1,
                            },
                            { key: "brand", label: t("ui.brand"), colSpan: 1 },
                            { key: "purchasePrice", label: t("ui.purchasePriceValuation"), type: "number", placeholder: "0.00", colSpan: 1 },
                          ]}
                          quickAddDefaults={{
                            companyId: form.companyId || (companies[0]?.id ?? ""),
                            productType: form.orderType === "SPARE_PART_SALE" ? "SPARE_PART" : "MACHINE",
                          }}
                          quickAddEndpoint="/api/products"
                          notifyEntities={["products", "inventory"]}
                          onQuickAddSuccess={(item) => {
                            setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                            updateTradeInRow(index, {
                              productId: item.id,
                              name: item.name,
                              brand: (item as Product).brand || row.brand,
                            });
                            toastSuccess(t("ui.theProductWasAddedAnd"));
                          }}
                        />
                        <select value={row.condition} onChange={(e) => updateTradeInRow(index, { condition: e.target.value })} className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500">
                          <option value="">{t("ui.status")}</option>
                          <option value="excellent">{t("ui.excellent")}</option>
                          <option value="good">{t("ui.good")}</option>
                          <option value="fair">{t("ui.acceptable")}</option>
                          <option value="poor">{t("ui.poor")}</option>
                        </select>
                        <input type="number" min="1" placeholder={t("ui.quantity")} value={row.quantity} onChange={(e) => updateTradeInRow(index, { quantity: e.target.value })} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                        <input type="number" min="0" step="0.01" placeholder={t("ui.unitValue")} value={row.value} onChange={(e) => updateTradeInRow(index, { value: e.target.value })} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                        <input type="text" placeholder={t("ui.serialNumberOptional")} value={row.serialNumber} onChange={(e) => updateTradeInRow(index, { serialNumber: e.target.value })} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                        <input type="text" placeholder={t("ui.notesDescriptionOptional")} value={row.notes} onChange={(e) => updateTradeInRow(index, { notes: e.target.value })} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {/* An empty company list used to be a dead form: no company to pick,
              so the treasury and warehouse fields never enabled and nothing
              said why. Say it, and say who fixes it. */}
          {companies.length === 0 && (
            <div role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">مفيش شركة متاحة لحسابك.</p>
              <p className="mt-1 text-xs">
                الفاتورة محتاجة شركة، والخزائن والمخازن بتفتح بعد اختيارها. لو حسابك مربوط بشركة، اطلب من المدير
                يتأكد من ربط الحساب بالشركة من شاشة المستخدمين؛ ولو الحساب لمجموعة شركات، اطلب منه صلاحية عرض الشركات.
              </p>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("companies.selectCompany")}</label><select value={form.companyId} onChange={(e) => { setForm({ ...form, companyId: e.target.value, customerId: "" }); setFormFieldErrors((prev) => ({ ...prev, company: undefined })); }} aria-invalid={Boolean(formFieldErrors.company)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required><option value="">{t("companies.selectCompany")}</option>{companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}</select>{formFieldErrors.company && <p role="alert" className="text-xs font-medium text-red-600">{formFieldErrors.company}</p>}</div>
            <SelectWithAdd
              label={t("sales.customer")}
              value={form.customerId}
              onChange={(v) => {
                setForm({ ...form, customerId: v });
                setFormFieldErrors((prev) => ({ ...prev, customer: undefined }));
                void loadCustomerBalance(v);
              }}
              options={(form.companyId
                ? customersForCompany(customers, form.companyId)
                : customers
              ).map((c) => ({ value: c.id, label: c.name }))}
              remoteSearch={(query) => searchCustomers(query, form.companyId || undefined)}
              valueLabel={customers.find((c) => c.id === form.customerId)?.name}
              placeholder={t("sales.selectCustomer")}
              required
              quickAddDefaults={{ companyId: form.companyId }}
              quickAddTitle={t("ui.addANewCustomer")}
              quickAddFields={[
                { key: "companyId", label: "", type: "hidden" },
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
                setForm((f) => ({ ...f, customerId: item.id }));
              }}
            />
            {(() => {
              const sel = customers.find((c) => c.id === form.customerId);
              if (sel && (sel.remainingDebt ?? 0) < 0) {
                const credit = Math.abs(sel.remainingDebt ?? 0);
                return (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                    {t("ui.p1P2Egp_4", { p1: t("sales.creditNotice"), p2: formatNumberAr(credit) })}
                  </div>
                );
              }
              return null;
            })()}
            {formFieldErrors.customer && <p role="alert" className="text-xs font-medium text-red-600">{formFieldErrors.customer}</p>}
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("ui.engineerOptional")}</label><SearchableSelect value={form.engineerId} onChange={(v) => setForm({ ...form, engineerId: v })} options={engineers.map((engineer) => ({ value: engineer.id, label: engineer.name }))} placeholder={t("ui.engineerOptional")} /></div>
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("ui.orderType")}</label><select value={form.orderType} onChange={(e) => setForm({ ...form, orderType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"><option value="MACHINE_SALE">{ORDER_TYPE_LABELS(t).MACHINE_SALE}</option><option value="SPARE_PART_SALE">{ORDER_TYPE_LABELS(t).SPARE_PART_SALE}</option></select></div>
            <SelectWithAdd
              label={t("sales.category")}
              value={form.categoryId}
              onChange={(v) => setForm({ ...form, categoryId: v })}
              options={salesCategories
                .filter((c) => !form.companyId || c.companyId === form.companyId)
                .map((c) => ({ value: c.id, label: c.name }))}
              placeholder={t("sales.noCategory")}
              quickAddTitle={t("ui.addANewSalesCategory")}
              quickAddFields={[
                {
                  key: "companyId",
                  label: t("ui.company_3"),
                  type: "select",
                  required: true,
                  options: companies.map((c) => ({ value: c.id, label: c.name })),
                  colSpan: 2,
                },
                { key: "name", label: t("ui.categoryName"), required: true, colSpan: 2 },
              ]}
              quickAddDefaults={{
                companyId: form.companyId || (companies[0]?.id ?? ""),
              }}
              quickAddEndpoint="/api/sales-categories"
              onQuickAddSuccess={(cat) => {
                setSalesCategories((prev) => (prev.some((c) => c.id === cat.id) ? prev : [...prev, cat]));
                setForm((f) => ({ ...f, categoryId: cat.id }));
                toastSuccess(t("ui.theSalesCategoryWasAdded"));
              }}
            />
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("ui.tax_2")}</label><div className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2.5"><input id="isTaxInvoice" type="checkbox" checked={form.isTaxInvoice} onChange={(e) => setForm({ ...form, isTaxInvoice: e.target.checked, taxRate: e.target.checked ? String(defaultVatRate) : "0" })} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" /><label htmlFor="isTaxInvoice" className="text-sm font-medium text-slate-700">{t("ui.taxInvoice")}</label>{form.isTaxInvoice && <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">{resolveTaxRate(true, form.taxRate, defaultVatRate)}%</span>}</div></div>
            {form.isTaxInvoice && <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("sales.taxRate")}</label><input type="number" min="0" step="0.01" placeholder={t("sales.taxRate")} value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>}
            {/* The item grid has its own discount column. This one belongs to
                the whole invoice, and it says so: the two used to carry the same
                word «الخصم», and an accountant typing in the wrong one only found
                out when the save refused it. */}
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <label htmlFor="invoice-discount" className="block text-sm font-semibold text-slate-800">{t("sales.invoiceDiscount")}</label>
              <div className="flex gap-2">
                <input id="invoice-discount" type="number" placeholder={t("sales.invoiceDiscount")} value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                <select aria-label={t("sales.invoiceDiscount")} value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value })} className="min-w-[7rem] rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"><option value="FIXED">{t("sales.discountTypeFixed")}</option><option value="PERCENTAGE">{t("sales.discountTypePercent")}</option></select>
              </div>
              <p className="text-xs text-slate-500">{t("sales.invoiceDiscountHint")}</p>
              {formFieldErrors.discount && <p role="alert" className="text-xs font-medium text-red-600">{formFieldErrors.discount}</p>}
            </div>
          </div>

          {/* طريقة الدفع وشروط السداد - إبراز الحساب الآجل والمدفوع والمتبقي */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <Wallet size={16} className="text-blue-600" />
                {t("ui.paymentMethodAndPaymentTerms")}
              </h3>
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                form.paymentMethod === "CASH" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"
              }`}>
                {form.paymentMethod === "CASH" ? t("ui.cashPaymentImmediate") : t("ui.creditPaymentOnAccount")}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="paymentMethod" className="block text-sm font-medium text-slate-700">{t("ui.paymentMethod")} <span className="text-red-500">*</span></label>
                <select id="paymentMethod"
                  value={form.paymentMethod === "CREDIT" ? "CREDIT" : form.paymentMethod}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm({ ...form, paymentMethod: val, paidAmount: val === "CASH" ? "" : form.paidAmount });
                  }}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="CASH">{t("ui.p1PaidInFullIn", { p1: PAYMENT_METHOD_LABELS(t).CASH })}</option>
                  <option value="CREDIT">{t("ui.p1CreditPayment", { p1: PAYMENT_METHOD_LABELS(t).CREDIT })}</option>
                </select>
              </div>

              {/* Which treasury takes the cash. Without it every cash sale landed
                  in the company's default box, so a branch or a bank account
                  could never be reconciled. */}
              {(form.paymentMethod === "CASH" || (parseFloat(form.paidAmount) || 0) > 0) && (
                <div className="space-y-1.5">
                  <label htmlFor="treasury_2" className="block text-sm font-medium text-slate-700">{t("ui.treasury_2")} <span className="text-red-500">*</span></label>
                  <select id="treasury_2"
                    value={form.treasuryId}
                    onChange={(e) => { setForm({ ...form, treasuryId: e.target.value }); setFormFieldErrors((prev) => ({ ...prev, treasury: undefined })); }}
                    aria-invalid={Boolean(formFieldErrors.treasury)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  >
                    <option value="">{t("ui.chooseTheTreasury")}</option>
                    {treasuries
                      .filter((tr) => !form.companyId || tr.companyId === form.companyId || tr.companyId === null)
                      .map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name}
                        </option>
                      ))}
                  </select>
                  {formFieldErrors.treasury && <p role="alert" className="text-xs font-medium text-red-600">{formFieldErrors.treasury}</p>}
                </div>
              )}

              {liveSalesTotals.subtotal > 0 && (
                <div className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
                  <div className="flex justify-between text-slate-600"><span>{t("ui.totalBeforeDiscountAndTax")}</span><span>{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.subtotal) })}</span></div>
                  {liveSalesTotals.orderDiscount > 0 && <div className="flex justify-between text-slate-600"><span>{t("ui.discount")}</span><span>{t("ui.p1Egp_7", { p1: formatNumberAr(liveSalesTotals.orderDiscount) })}</span></div>}
                  {liveSalesTotals.taxAmount > 0 && <div className="flex justify-between text-amber-700"><span>{t("ui.valueAddedTaxP1", { p1: liveSalesTotals.taxRate })}</span><span>{t("ui.p1Egp_8", { p1: formatNumberAr((Math.round(liveSalesTotals.taxAmount * 100) / 100)) })}</span></div>}
                  <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900"><span>{t("ui.invoiceTotal")}</span><span>{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.total) })}</span></div>
                </div>
              )}

              {form.paymentMethod === "CASH" ? (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-700">{t("ui.amountPaid")}</label>
                  <div className="flex items-center justify-between rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-800">
                    <span>{t("ui.paidFullyInCash")}</span>
                    <span>{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.netPayable) })}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-slate-700">
                      {t("ui.amountPaidOfTheCredit")} <span className="text-xs text-slate-400 font-normal">{t("ui.ifAny")}</span>
                    </label>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, paidAmount: "0" })}
                        className="text-[11px] font-medium text-amber-700 hover:underline"
                      >
                        {t("ui.withNoDownPayment0")}
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, paidAmount: String(liveSalesTotals.netPayable) })}
                        className="text-[11px] font-medium text-blue-700 hover:underline"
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
                    onChange={(e) => setForm({ ...form, paidAmount: e.target.value })}
                    className={`w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 ${
                      liveSalesTotals.isOverpaid
                        ? "border-red-400 bg-red-50 text-red-900 focus:border-red-500 focus:ring-red-400"
                        : "border-gray-300 bg-white focus:border-blue-500 focus:ring-blue-500"
                    }`}
                  />
                  {liveSalesTotals.isOverpaid && (
                    <p className="text-xs font-medium text-red-600">
                      {t("ui.warningTheAmountPaidP1", { p1: formatNumberAr(liveSalesTotals.paid), p2: formatNumberAr(liveSalesTotals.netPayable) })}
                    </p>
                  )}
                </div>
              )}
            </div>

            {form.paymentMethod !== "CASH" && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center sm:text-start">
                  <div className="rounded-lg bg-white/80 p-2.5 border border-amber-200">
                    <span className="text-xs text-slate-500 block">{t("ui.totalInvoiceDue")}</span>
                    <span className="text-sm font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.netPayable) })}</span>
                  </div>
                  <div className="rounded-lg bg-white/80 p-2.5 border border-amber-200">
                    <span className="text-xs text-slate-500 block">{t("ui.paidUpFrontOfThe")}</span>
                    <span className="text-sm font-bold text-emerald-700">{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.paid) })}</span>
                  </div>
                  <div className="rounded-lg bg-amber-100 p-2.5 border border-amber-300">
                    <span className="text-xs text-amber-800 font-medium block">{t("ui.remainingOnCreditADebt")}</span>
                    <span className="text-base font-extrabold text-amber-950">{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.remaining) })}</span>
                  </div>
                </div>
                <p className="mt-2 text-xs text-amber-800 leading-relaxed">
                  {t("ui.theRemainingAmount")}<strong>{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.remaining) })}</strong>{t("ui.willBePostedToThe")}
                </p>
              </div>
            )}
          </div>

          {formMode === "tradeIn" && (
            <div className="rounded-xl border border-amber-200 bg-gradient-to-l from-amber-50 to-white p-4">
              <h4 className="mb-3 text-sm font-bold text-amber-800">{t("ui.accountSummary_2")}</h4>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-slate-600"><span>{t("ui.totalItemsReceived")}</span><span className="font-medium">{t("ui.p1Egp_2", { p1: formatNumberAr(liveSalesTotals.subtotal) })}</span></div>
                <div className="flex justify-between text-amber-700"><span>{t("ui.valueOfTheTradeIn", { p1: itemsCountLabel(tradeInRows.filter((row) => row.productId || row.name.trim() || Number(row.value) > 0).length) })}</span><span className="font-bold">{t("ui.p1Egp_7", { p1: formatNumberAr(liveSalesTotals.tradeInVal) })}</span></div>
                <div className="border-t border-amber-200 pt-2 flex justify-between text-slate-800 font-semibold"><span>{liveSalesTotals.netAfterTradeIn < 0 ? t("ui.dueToTheCustomerAfterTheTrade") : t("ui.netDueAfterTheTrade")}</span><span>{t("ui.p1Egp_2", { p1: formatNumberAr(Math.abs(liveSalesTotals.netAfterTradeIn)) })}</span></div>
              </div>
            </div>
          )}

          <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("common.notes")}</label><textarea placeholder={t("common.notes")} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" rows={2} /></div>

          <div className="rounded-xl border border-gray-200 bg-slate-50 p-4">
            {formFieldErrors.items && <p role="alert" className="mb-2 text-xs font-medium text-red-600">{formFieldErrors.items}</p>}
            <div className="mb-4 flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-700">{t("sales.items")}</h3><button type="button" onClick={addItemRow} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800"><Plus size={16} />{t("purchases.addRow")}</button></div>
            {!form.companyId && (
              <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">{t("sales.selectCompanyFirst")}</p>
            )}
            <div ref={itemRowsRef} className="space-y-3">{itemRows.map((row, index) => {
              const selectedProduct = products.find((product) => product.id === row.productId);
              // The API deducts from the SELECTED company's main warehouse, so the
              // number shown here must be that company's stock — not the global
              // total, which would let the user enter a qty the sale then rejects.
              // The figure belongs to the store this line ships from: the same
              // product can be short in one warehouse and plentiful in another.
              const rowWarehouseId = row.warehouseId || mainWarehouseId;
              const warehouseStock = row.productId ? stockByWarehouse[rowWarehouseId]?.[row.productId] : undefined;
              const availableQty = row.productId
                ? (warehouseStock ?? inventoryByProductPerCompany[form.companyId]?.[row.productId] ?? 0)
                : 0;
              const totalAllWarehouses = row.productId ? (totalStockByProduct[row.productId] ?? 0) : 0;
              const rowPrice = selectedProduct
                ? row.priceTier === "custom"
                  ? Number(row.unitPrice) || 0
                  : getProductTierPrice(selectedProduct, row.priceTier || "newCustomer")
                : 0;
              const ph = row.productId ? priceHistory[row.productId] : undefined;
              const phLoading = row.productId ? Boolean(priceHistoryLoading[row.productId]) : false;
              const lastSaleTierLabel = ph?.lastSaleTier && PRICE_TIER_LABELS(t)[ph.lastSaleTier] ? PRICE_TIER_LABELS(t)[ph.lastSaleTier] : null;
              return (
                <div key={row.rowId} data-sales-item-row={index}>
                  <div className="rounded-lg border border-gray-200 bg-white p-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(260px,2.2fr)_1fr_1fr_1fr_1fr_1fr_auto]">
                      <div data-line={index} data-field="product">
                        <SelectWithAdd
                          label={t("sales.product")}
                          value={row.productId}
                          onChange={(v) => {
                            // The order type follows the product the user picked,
                            // so a spare part never keeps «بيع جهاز».
                            const picked = products.find((product) => product.id === v);
                            if (picked) {
                              const nextType = picked.productType === "SPARE_PART" ? "SPARE_PART_SALE" : "MACHINE_SALE";
                              if (nextType !== form.orderType) setForm((prev) => ({ ...prev, orderType: nextType }));
                            }
                            // The line's price is the tier's price the moment the
                            // product is chosen. It used to stay empty while the
                            // screen showed the tier price, so a line that looked
                            // filled was rejected as «سطر غير مكتمل».
                            const tier = row.priceTier || "newCustomer";
                            const price = picked ? getProductTierPrice(picked, tier === "custom" ? "newCustomer" : tier) : 0;
                            updateItemRow(index, {
                              productId: v,
                              priceTier: tier,
                              ...(tier === "custom" ? {} : { unitPrice: v ? String(price) : "" }),
                            });
                          }}
                          options={rowProductOptions}
                          placeholder={form.companyId ? t("purchases.selectProduct") : t("sales.selectCompanyFirstShort")}
                          onCustomAdd={() => {
                            if (!form.companyId) { setFormFieldErrors({ company: t("sales.selectCompany") }); return; }
                            setActiveProductRowIdx(index);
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
                            { key: "retailPrice", label: t("ui.retailPrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                            { key: "wholesalePrice", label: t("ui.wholesalePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                            { key: "purchasePrice", label: t("ui.purchasePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                          ]}
                          quickAddDefaults={{
                            companyId: form.companyId,
                            productType: "SPARE_PART",
                          }}
                          quickAddEndpoint="/api/products"
                          notifyEntities={["products", "inventory"]}
                          onQuickAddSuccess={(item) => {
                            setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                            // The new product is not in this render's `products`
                            // yet, so price it directly from the created record.
                            const tier = row.priceTier || defaultTier;
                            const price = getProductTierPrice(item as Product, tier === "custom" ? defaultTier : tier);
                            updateItemRow(index, { productId: item.id, priceTier: tier, unitPrice: String(price) });
                            toastSuccess(t("ui.theProductWasAddedAnd"));
                          }}
                        />
                        {selectedProduct && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-500">
                            <span>{t("ui.available")} <span className={`font-semibold ${!form.companyId ? "text-amber-600" : availableQty > 0 ? "text-emerald-700" : "text-rose-600"}`}>{!form.companyId ? t("ui.chooseTheCompanyFirst") : inventoryReady ? availableQty : "…"}</span>
                              {form.companyId && totalAllWarehouses !== availableQty && (
                                <span className="ms-1 text-xs text-slate-400">{t("ui.ofP1AcrossAllWarehouses", { p1: totalAllWarehouses })}</span>
                              )}
                            </span>
                            {/* The balance is shown as it really stands: a deficit
                                stays negative until a purchase covers it. */}
                            {form.companyId && availableQty < 0 && (
                              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">{t("inventory.negativeBadge")}</span>
                            )}
                            {ph?.lastSalePrice != null && lastSaleTierLabel && (
                              <span>{t("ui.lastSale")} <span className="font-semibold text-slate-700">{formatNumberAr(ph.lastSalePrice)}</span> · <span className="font-medium text-blue-600">{lastSaleTierLabel}</span></span>
                            )}
                          </div>
                        )}
                      </div>
                      <div>
                        <label htmlFor="warehouse" className="mb-1.5 block text-sm font-medium text-slate-700">{t("ui.warehouse")}</label>
                        <select id="warehouse"
                          aria-label={t("ui.warehouse")}
                          value={rowWarehouseId}
                          onChange={(e) => updateItemRow(index, { warehouseId: e.target.value })}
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
                        {row.productId && form.companyId && warehouses.length > 0 && (
                          <p className="mt-1 text-xs text-slate-500">
                            {t("ui.availableInThisWarehouse")}: <span className="font-semibold text-slate-700">{availableQty}</span>
                          </p>
                        )}
                      </div>
                      <div>
                        <label htmlFor="priceTier" className="mb-1.5 block text-sm font-medium text-slate-700">{t("ui.priceTier")}</label>
                        <select id="priceTier" aria-label={t("ui.priceTier")} value={row.priceTier} onChange={(e) => {
                          const tier = e.target.value;
                          const picked = row.productId ? products.find((product) => product.id === row.productId) : undefined;
                          // Changing the tier changes the money: the line takes the
                          // new tier's price instead of keeping the old number.
                          const price = picked && tier !== "custom" ? getProductTierPrice(picked, tier) : undefined;
                          updateItemRow(index, { priceTier: tier, ...(price === undefined ? {} : { unitPrice: String(price) }) });
                        }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"><option value="legacyCustomer">{t("ui.existingCustomer")}</option><option value="newCustomer">{t("ui.newCustomer")}</option><option value="jumlaMachines">{t("ui.jumlaMachinesCo")}</option><option value="jumlaParts">{t("ui.jumlaSparePartsCo")}</option><option value="sectori">{t("ui.sectoriCompany")}</option><option value="engineer">{t("ui.engineer")}</option><option value="custom">{t("ui.freePriceOptional")}</option></select>
                      </div>
                      <div>
                        <label htmlFor="qty" className="mb-1.5 block text-sm font-medium text-slate-700">{t("sales.qty")}</label>
                        <input id="qty" data-line={index} data-field="quantity" aria-invalid={qtyErrors[index] ? true : undefined} aria-label={t("sales.qty")} type="number" min="1" value={row.quantity} onChange={(e) => { updateItemRow(index, { quantity: e.target.value }); if (qtyErrors[index]) setQtyErrors((prev) => { const next = { ...prev }; delete next[index]; return next; }); }} className={`w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 ${qtyErrors[index] ? "border-red-400 focus:border-red-500 focus:ring-red-500" : "border-gray-300 focus:border-blue-500 focus:ring-blue-500"}`} />
                        {(qtyErrors[index] || rowErrors[index]) && (
                          <p className="mt-1 text-xs font-medium text-red-600" role="alert">{qtyErrors[index] || rowErrors[index]}</p>
                        )}
                      </div>
                      <div>
                        <label htmlFor="unitPrice" className="mb-1.5 block text-sm font-medium text-slate-700">{t("sales.unitPrice")}{row.priceTier === "custom" && <span className="ms-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">{t("ui.free")}</span>}</label>
                        <input id="unitPrice" data-line={index} data-field="unitPrice" aria-invalid={rowErrors[index] ? true : undefined} aria-label={t("sales.unitPrice")} type="number" min="0" step="0.01" value={row.unitPrice} onChange={(e) => updateItemRow(index, { unitPrice: e.target.value })} placeholder={row.priceTier === "custom" ? t("ui.writeThePriceFreely") : undefined} className={`w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 ${row.priceTier === "custom" ? "border-amber-400 bg-amber-50/50 focus:border-amber-500 focus:ring-amber-500" : "border-gray-300 focus:border-blue-500 focus:ring-blue-500"}`} />
                        {row.productId && row.priceTier !== "custom" && !(Number(row.unitPrice) > 0) && (
                          <p className="mt-1 text-xs text-amber-700">{t("ui.thisTierSPriceIs")}</p>
                        )}
                      </div>
                      <div>
                        <label htmlFor="discount" className="mb-1.5 block text-sm font-medium text-slate-700">{t("sales.discount")}</label>
                        <input id="discount" aria-label={t("sales.discount")} type="number" min="0" step="0.01" value={row.discount} onChange={(e) => updateItemRow(index, { discount: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                      </div>
                      {itemRows.length > 1 && <button type="button" aria-label={t("ui.deleteTheLine")} onClick={() => setItemRows((rows) => removeItemRow(rows, index))} className="mt-7 inline-flex h-11 w-11 items-center justify-center self-start rounded-lg border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100">×</button>}
                    </div>
                    {selectedProduct && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-blue-50/60 px-3 py-2">
                        <span className="text-sm text-slate-700"><span className="font-semibold">{t("ui.currentPriceP1", { p1: PRICE_TIER_LABELS(t)[row.priceTier] || "—" })}</span> {formatNumberAr(rowPrice)}</span>
                        {phLoading && (
                          <span className="text-sm text-slate-400">{t("ui.loadingTheLastPrice")}</span>
                        )}
                        {!phLoading && ph?.lastSalePrice != null && (
                          <span className="text-sm font-semibold text-indigo-700">{t("ui.lastSaleP1P2", { p1: formatNumberAr(ph.lastSalePrice), p2: lastSaleTierLabel ? ` (${lastSaleTierLabel})` : "" })}</span>
                        )}
                        {!phLoading && ph?.lastPurchasePrice != null && (
                          <span className="text-sm font-semibold text-emerald-700">{t("ui.lastPurchaseP1", { p1: formatNumberAr(ph.lastPurchasePrice) })}</span>
                        )}
                        {!phLoading && ph && ph.lastSalePrice == null && ph.lastPurchasePrice == null && (
                          <span className="text-sm text-slate-400">{t("ui.noPreviousPriceRecord")}</span>
                        )}
                        {!phLoading && !ph && priceHistoryFailed && (
                          <span className="text-sm font-medium text-rose-600">{t("ui.couldNotLoadTheLastPrice")}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}</div>
          </div>

          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <FormModal open={showInterForm} onClose={() => { setShowInterForm(false); setEditingId(null); setInterForm(makeBlankInterForm()); }} title={editingId ? t("ui.editInternalSaleP1", { p1: editingRef ? ` — ${editingRef}` : "" }) : t("sales.interCompanySale")} wide>
        <form noValidate onSubmit={handleInterCreate} className="space-y-5">
          <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50 p-4 text-sm text-indigo-800">
            {t("sales.interCompanyHint")}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="fromCompany" className="block text-sm font-medium text-slate-700">{t("sales.fromCompany")}</label>
              <select id="fromCompany" value={interForm.fromCompanyId} onChange={(e) => setInterForm({ ...interForm, fromCompanyId: e.target.value, fromTreasuryId: "", toCompanyId: e.target.value === interForm.toCompanyId ? "" : interForm.toCompanyId })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required>
                <option value="">{t("companies.selectCompany")}</option>
                {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="toCompany" className="block text-sm font-medium text-slate-700">{t("sales.toCompany")}</label>
              <select id="toCompany" value={interForm.toCompanyId} onChange={(e) => handleInterToCompanyChange(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required>
                <option value="">{t("companies.selectCompany")}</option>
                {companies.filter((c) => c.id !== interForm.fromCompanyId).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="theSellingCompanySTreasury" className="block text-sm font-medium text-slate-700">{t("ui.theSellingCompanySTreasury")}{interForm.fromCompanyId ? ` — ${companies.find((c) => c.id === interForm.fromCompanyId)?.name ?? ""}` : ""}</label>
              <select id="theSellingCompanySTreasury" value={interForm.fromTreasuryId} onChange={(e) => setInterForm({ ...interForm, fromTreasuryId: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">{t("ui.theDefaultTreasury")}</option>
                {treasuries.filter((x) => !interForm.fromCompanyId || x.companyId === interForm.fromCompanyId || x.companyId === null).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}{x.companyId === null ? t("ui.shared") : ""}{typeof x.currentBalance === "number" ? t("ui.balanceP1Egp", { p1: formatNumberAr(x.currentBalance) }) : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="theBuyingCompanySTreasury" className="block text-sm font-medium text-slate-700">{t("ui.theBuyingCompanySTreasury")}{interForm.toCompanyId ? ` — ${companies.find((c) => c.id === interForm.toCompanyId)?.name ?? ""}` : ""}</label>
              <select id="theBuyingCompanySTreasury" value={interForm.toTreasuryId} onChange={(e) => setInterForm({ ...interForm, toTreasuryId: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">{t("ui.theDefaultTreasury")}</option>
                {treasuries.filter((x) => !interForm.toCompanyId || x.companyId === interForm.toCompanyId || x.companyId === null).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}{x.companyId === null ? t("ui.shared") : ""}{typeof x.currentBalance === "number" ? t("ui.balanceP1Egp", { p1: formatNumberAr(x.currentBalance) }) : ""}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500">{t("ui.ifThePayingTreasuryS")}</p>
            </div>
            {/* Which store the goods leave and which one receives them. The
                internal sale is an ownership transfer, so the goods have to
                land in the buyer's store — and the seller may ship from a
                branch, not only from the main warehouse. */}
            <div className="space-y-1.5">
              <label htmlFor="interFromWarehouse" className="block text-sm font-medium text-slate-700">
                {t("ui.fromWarehouse")}{interForm.fromCompanyId ? ` — ${companies.find((c) => c.id === interForm.fromCompanyId)?.name ?? ""}` : ""}
              </label>
              <select
                id="interFromWarehouse"
                value={interForm.fromWarehouseId}
                onChange={(e) => setInterForm({ ...interForm, fromWarehouseId: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t("ui.theMainWarehouse")}</option>
                {interWarehouses.filter((w) => interForm.fromCompanyId && w.companyId === interForm.fromCompanyId).map((w) => (
                  <option key={w.id} value={w.id}>{w.name}{w.isMain ? ` · ${t("ui.main")}` : ""}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="interToWarehouse" className="block text-sm font-medium text-slate-700">
                {t("ui.toWarehouse")}{interForm.toCompanyId ? ` — ${companies.find((c) => c.id === interForm.toCompanyId)?.name ?? ""}` : ""}
              </label>
              <select
                id="interToWarehouse"
                value={interForm.toWarehouseId}
                onChange={(e) => setInterForm({ ...interForm, toWarehouseId: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t("ui.theMainWarehouse")}</option>
                {interWarehouses.filter((w) => interForm.toCompanyId && w.companyId === interForm.toCompanyId).map((w) => (
                  <option key={w.id} value={w.id}>{w.name}{w.isMain ? ` · ${t("ui.main")}` : ""}</option>
                ))}
              </select>
            </div>
            <SelectWithAdd
              label={t("sales.customer")}
              value={interForm.customerId}
              onChange={(v) => setInterForm({ ...interForm, customerId: v })}
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
              remoteSearch={(query) => searchCustomers(query, interForm.fromCompanyId || undefined)}
              valueLabel={customers.find((c) => c.id === interForm.customerId)?.name}
              placeholder={t("sales.selectCustomer")}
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
                setInterForm((f) => ({ ...f, customerId: item.id }));
              }}
            />
            <div className="space-y-1.5">
              <label htmlFor="orderType" className="block text-sm font-medium text-slate-700">{t("sales.orderType")}</label>
              <select id="orderType" value={interForm.orderType} onChange={(e) => setInterForm({ ...interForm, orderType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="MACHINE_SALE">{ORDER_TYPE_LABELS(t).MACHINE_SALE}</option>
                <option value="SPARE_PART_SALE">{ORDER_TYPE_LABELS(t).SPARE_PART_SALE}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="category" className="block text-sm font-medium text-slate-700">{t("sales.category")}</label>
              <select id="category" value={interForm.categoryId} onChange={(e) => setInterForm({ ...interForm, categoryId: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">{t("sales.noCategory")}</option>
                {salesCategories.filter((c, i, all) => (!interForm.toCompanyId || c.companyId === interForm.toCompanyId) && (interForm.toCompanyId || all.findIndex((o) => o.name === c.name) === i)).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">{t("ui.engineerOptional")}</label>
              <SearchableSelect value={interForm.engineerId} onChange={(v) => setInterForm({ ...interForm, engineerId: v })} options={engineers.map((engineer) => ({ value: engineer.id, label: engineer.name }))} placeholder={t("ui.engineerOptional")} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="paymentMethod-2" className="block text-sm font-medium text-slate-700">{t("sales.paymentMethod")} ({t("sales.customer")})</label>
              <select id="paymentMethod-2" value={interForm.paymentMethod === "CASH" ? "CASH" : "CREDIT"} onChange={(e) => setInterForm({ ...interForm, paymentMethod: e.target.value, paidAmount: e.target.value === "CASH" ? "" : interForm.paidAmount })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="CASH">{PAYMENT_METHOD_LABELS(t).CASH}</option>
                <option value="CREDIT">{PAYMENT_METHOD_LABELS(t).CREDIT}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">{t("ui.amountPaidByTheCustomer", { p1: interForm.paymentMethod !== "CASH" ? t("ui.theCreditDownPayment") : "" })}</label>
              {interForm.paymentMethod === "CASH" ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-800">
                  {t("ui.p1EgpPaidFullyIn", { p1: formatNumberAr(liveInterTotals.customerTotal) })}
                </div>
              ) : (
                <input type="number" min="0" step="0.01" placeholder={t("ui.0FullyOnCredit")} value={interForm.paidAmount} onChange={(e) => setInterForm({ ...interForm, paidAmount: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              )}
              {interForm.paymentMethod !== "CASH" && (
                <div className="flex justify-between text-xs text-amber-800 bg-amber-50 rounded-lg p-2 border border-amber-200">
                  <span>{t("ui.total_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.customerTotal) })}</b></span>
                  <span>{t("ui.paid_3")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.custPaid) })}</b></span>
                  <span>{t("ui.remainingOnCredit")} <b className="text-amber-950 font-bold">{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.custRemaining) })}</b></span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="interCompanyPayment" className="block text-sm font-medium text-slate-700">{t("sales.interCompanyPayment")} ({t("sales.toCompany")})</label>
              <select id="interCompanyPayment" value={interForm.internalPaymentMethod === "CASH" ? "CASH" : "CREDIT"} onChange={(e) => setInterForm({ ...interForm, internalPaymentMethod: e.target.value, internalPaidAmount: e.target.value === "CASH" ? "" : interForm.internalPaidAmount })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="CREDIT">{PAYMENT_METHOD_LABELS(t).CREDIT}</option>
                <option value="CASH">{PAYMENT_METHOD_LABELS(t).CASH}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">{t("ui.paidInTheInternalSale", { p1: interForm.internalPaymentMethod !== "CASH" ? t("ui.theCreditDownPayment") : "" })}</label>
              {interForm.internalPaymentMethod === "CASH" ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-800">
                  {t("ui.p1EgpPaidFullyIn", { p1: formatNumberAr(liveInterTotals.internalTotal) })}
                </div>
              ) : (
                <input type="number" min="0" step="0.01" placeholder={t("ui.0FullyOnCredit")} value={interForm.internalPaidAmount} onChange={(e) => setInterForm({ ...interForm, internalPaidAmount: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              )}
              {interForm.internalPaymentMethod !== "CASH" && (
                <div className="flex justify-between text-xs text-indigo-800 bg-indigo-50 rounded-lg p-2 border border-indigo-200">
                  <span>{t("ui.total_2")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.internalTotal) })}</b></span>
                  <span>{t("ui.paid_4")} <b>{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.intPaid) })}</b></span>
                  <span>{t("ui.remainingOnCredit")} <b className="text-indigo-950 font-bold">{t("ui.p1Egp_2", { p1: formatNumberAr(liveInterTotals.intRemaining) })}</b></span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">{t("sales.total")}</label>
              <div className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2.5">
                <input id="interIsTax" type="checkbox" checked={interForm.isTaxInvoice} onChange={(e) => setInterForm({ ...interForm, isTaxInvoice: e.target.checked, taxRate: e.target.checked ? String(defaultVatRate) : "0" })} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                <label htmlFor="interIsTax" className="text-sm font-medium text-slate-700">{t("ui.taxInvoice")}</label>
                {interForm.isTaxInvoice && <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">{resolveTaxRate(true, interForm.taxRate, defaultVatRate)}%</span>}
              </div>
            </div>
            {interForm.isTaxInvoice && <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("sales.taxRate")}</label><input type="number" min="0" step="0.01" value={interForm.taxRate} onChange={(e) => setInterForm({ ...interForm, taxRate: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>}
            <div className="space-y-1.5">
              <label htmlFor="discount-2" className="block text-sm font-medium text-slate-700">{t("sales.discount")}</label>
              <input id="discount-2" type="number" min="0" value={interForm.discount} onChange={(e) => setInterForm({ ...interForm, discount: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="notes" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
            <textarea id="notes" value={interForm.notes} onChange={(e) => setInterForm({ ...interForm, notes: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" rows={2} />
          </div>

          <div className="rounded-lg border border-gray-200 bg-slate-50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-700">{t("sales.items")}</h3>
              <button type="button" onClick={() => setInterRows((rows) => appendRow(rows, { rowId: nextRowId(), productId: "", quantity: "", internalPrice: "", customerPrice: "", costPrice: "" }))} className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-800"><Plus size={16} />{t("purchases.addRow")}</button>
            </div>
            <div className="space-y-3">
              {interRows.map((row, index) => {
                const selectedProduct = products.find((p) => p.id === row.productId);
                // The figure belongs to the store the goods leave, not to the
                // whole company: it read 7 while the main warehouse held 1 and
                // the other 6 sat in a branch (D56).
                const interFromWarehouseId =
                  interForm.fromWarehouseId ||
                  interWarehouses.find((w) => w.companyId === interForm.fromCompanyId && w.isMain)?.id ||
                  warehouses.find((w) => w.companyId === interForm.fromCompanyId && w.isMain)?.id ||
                  "";
                const interCompanyStock = inventoryByProductPerCompany[interForm.fromCompanyId]?.[row.productId] ?? 0;
                const interWarehouseStock = interFromWarehouseId ? stockByWarehouse[interFromWarehouseId]?.[row.productId] : undefined;
                const availableQty = row.productId ? (interWarehouseStock ?? interCompanyStock) : 0;
                const totalAllWarehouses = interCompanyStock;
                const targetTier = COMPANY_ORDER_TIERS[interForm.toCompanyId] || "sectori";
                const tierPrice = selectedProduct && interForm.toCompanyId ? getProductTierPrice(selectedProduct, targetTier) : null;
                const hasMissingTierPrice = tierPrice !== null && tierPrice <= 0;
                return (
                  <div key={row.rowId} className="grid gap-2 rounded-lg border border-gray-200 bg-white p-3 sm:grid-cols-[1.2fr_90px_130px_130px_110px_auto]">
                    <div>
                      <SelectWithAdd
                        label={t("sales.product")}
                        value={row.productId}
                        onChange={(v) => {
                          // The internal purchase price is the item's cost and the
                          // unit price is the destination company's tier price —
                          // both were left for the reader to retype.
                          const picked = companyProducts(interForm.fromCompanyId).find((product) => product.id === v);
                          const tier = COMPANY_ORDER_TIERS[interForm.toCompanyId] || "sectori";
                          const tierPrice = picked && interForm.toCompanyId ? getProductTierPrice(picked, tier) : 0;
                          updateInterRow(index, {
                            productId: v,
                            ...(picked ? { internalPrice: String(picked.purchasePrice ?? 0), customerPrice: tierPrice ? String(tierPrice) : "" } : {}),
                          });
                        }}
                        options={companyProducts(interForm.fromCompanyId).map((product) => ({ value: product.id, label: product.name }))}
                        placeholder={t("purchases.selectProduct")}
                        required
                        onCustomAdd={() => {
                          setActiveProductRowIdx(index);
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
                          { key: "retailPrice", label: t("ui.retailPrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                          { key: "wholesalePrice", label: t("ui.wholesalePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                          { key: "purchasePrice", label: t("ui.purchasePrice"), type: "number", placeholder: "0.00", colSpan: 1 },
                        ]}
                        quickAddDefaults={{
                          companyId: interForm.fromCompanyId || interForm.toCompanyId || (companies[0]?.id ?? ""),
                          productType: "SPARE_PART",
                        }}
                        quickAddEndpoint="/api/products"
                        notifyEntities={["products", "inventory"]}
                        onQuickAddSuccess={(item) => {
                          setProducts((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
                          updateInterRow(index, { productId: item.id });
                          toastSuccess(t("ui.theProductWasAddedAnd"));
                        }}
                      />
                      {selectedProduct && (
                        <div className="mt-1 text-[11px] text-slate-500">
                          {interFromWarehouseId || interWarehouses.some((w) => w.companyId === interForm.fromCompanyId)
                            ? t("ui.availableInThisWarehouse")
                            : t("ui.availableInTheChosenCompany")}{" "}
                          <span className={`font-semibold ${!interForm.fromCompanyId ? "text-amber-600" : availableQty > 0 ? "text-emerald-700" : "text-rose-600"}`}>{!interForm.fromCompanyId ? t("ui.chooseTheCompanyFirst") : availableQty}</span>
                          {interForm.fromCompanyId && totalAllWarehouses !== availableQty && (
                            <span className="ms-1 text-slate-400">{t("ui.ofP1AcrossAllWarehouses", { p1: totalAllWarehouses })}</span>
                          )}
                          {interForm.fromCompanyId && availableQty < 0 && (
                            <span className="ms-1 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">{t("inventory.negativeBadge")}</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="qty-2" className="mb-1 block text-[11px] font-medium text-gray-500">{t("sales.qty")}</label>
                      <input id="qty-2" type="number" min="1" required value={row.quantity} onChange={(e) => updateInterRow(index, { quantity: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    </div>
                    <div>
                      <label htmlFor="interCompanyPrice" className="mb-1 block text-[11px] font-medium text-gray-500">{t("sales.interCompanyPrice")}</label>
                      <input id="interCompanyPrice" type="number" min="0.01" step="0.01" required value={row.internalPrice} onChange={(e) => updateInterRow(index, { internalPrice: e.target.value })} className="w-full rounded-lg border border-indigo-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                      {hasMissingTierPrice && (
                        <p className="mt-1 text-[11px] font-medium text-amber-600">{t("ui.theTierPriceIsNot")}</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="unitPrice-2" className="mb-1 block text-[11px] font-medium text-gray-500">{t("sales.unitPrice")}</label>
                      <input id="unitPrice-2" type="number" min="0" step="0.01" required value={row.customerPrice} onChange={(e) => updateInterRow(index, { customerPrice: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    </div>
                    <div>
                      <label htmlFor="costPrice" className="mb-1 block text-[11px] font-medium text-gray-500">{t("sales.costPrice")}</label>
                      <input id="costPrice" type="number" min="0" step="0.01" value={row.costPrice} onChange={(e) => updateInterRow(index, { costPrice: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    </div>
                    {interRows.length > 1 && <button type="button" onClick={() => setInterRows((rows) => removeRowAt(rows, index))} className="rounded-lg border border-red-200 bg-red-50 px-2 text-red-600 transition hover:bg-red-100">×</button>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setShowInterForm(false)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
            <SubmitButton loading={savingInter} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-indigo-600 hover:bg-indigo-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("common.delete")}
        subject={
          deleteTarget
            ? `${salesOrderReference(deleteTarget)} · ${formatNumberAr(Number(deleteTarget.total ?? 0))} ج.م${
                deleteTarget.customer?.name ? ` · ${deleteTarget.customer.name}` : ""
              }`
            : undefined
        }
        consequences={
          deleteTarget
            ? [
                t("ui.theSaleInvoiceIsDeleted"),
                ...deleteTarget.items.map((line) =>
                  t("ui.theStockItMovedIsPutBack", {
                    p1: line.product?.name ?? "—",
                    p2: formatNumberAr(Number(line.quantity ?? 0)),
                  }),
                ),
                // A cash invoice is collected the moment it is issued, and its
                // paidAmount stays zero: the row said «نقدي — مسدد» while this
                // dialog said nothing was collected. The cash that comes back is
                // the paid figure, or the whole invoice when it was paid cash.
                (() => {
                  const paid = Number(deleteTarget.paidAmount ?? 0);
                  const cashBack = deleteTarget.paymentMethod === "CASH" ? (paid > 0.005 ? paid : Number(deleteTarget.total ?? 0)) : paid;
                  return cashBack > 0.005
                    ? t("ui.theTreasuryAmountItPaidIsPutBack", { p1: formatNumberAr(cashBack) })
                    : t("ui.nothingWasCollectedSoNoCashIsReversed");
                })(),
                t("ui.theBalanceOfP1IsPutBack", { p1: deleteTarget.customer?.name ?? "—" }),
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
        <FormModal open={!!viewingOrder} onClose={() => setViewingOrder(null)} title={viewingOrder ? t("ui.salesInvoiceDetailsP1", { p1: salesOrderReference(viewingOrder) }) : t("ui.salesInvoiceDetails")} wide>
          <div className="space-y-4">
            {(() => {
              const isTradeIn = orderKind(viewingOrder) === "tradeIn";
              const kind = viewingOrder.orderType === "SPARE_PART_SALE" ? "spare" : isTradeIn ? "tradein" : "machine";
              const cfg: Record<string, string> = { machine: "border-blue-200 bg-blue-50 text-blue-700", spare: "border-green-200 bg-green-50 text-green-700", tradein: "border-amber-200 bg-amber-50 text-amber-700" };
              const label = isTradeIn ? t("ui.tradeInInvoice") : (ORDER_TYPE_LABELS(t)[viewingOrder.orderType] || viewingOrder.orderType);
              return (
                <div className={`flex items-center justify-between rounded-xl border px-4 py-3 ${cfg[kind] || cfg.machine}`}>
                  <span className="text-sm font-bold">{label}</span>
                  <span className="text-xs opacity-80">{salesOrderReference(viewingOrder)}</span>
                </div>
              );
            })()}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div><span className="text-xs font-medium text-gray-500">{t("sales.orderNumber")}</span><p className="mt-1 text-sm font-medium text-slate-900">{salesOrderReference(viewingOrder)}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("common.company")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.company?.name || companies.find(c => c.id === viewingOrder.companyId)?.name || "—"}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("sales.customer")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.customer.name}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("sales.orderType")}</span><p className="mt-1 text-sm text-slate-900">{ORDER_TYPE_LABELS(t)[viewingOrder.orderType] || viewingOrder.orderType}</p></div>
              {viewingOrder.salesCategory && <div><span className="text-xs font-medium text-gray-500">{t("sales.category")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.salesCategory.name}</p></div>}
              <div><span className="text-xs font-medium text-gray-500">{t("sales.total")}</span><p className="mt-1 text-sm font-semibold text-slate-900">{formatNumberAr(viewingOrder.total)}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("sales.discount")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.discount > 0 ? `${viewingOrder.discount} (${viewingOrder.discountType === "FIXED" ? t("sales.discountTypeFixed") : t("sales.discountTypePercent")})` : "-"}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("sales.paymentMethod")}</span><p className="mt-1 text-sm font-medium text-slate-900">{PAYMENT_METHOD_LABELS(t)[viewingOrder.paymentMethod] || viewingOrder.paymentMethod}</p></div>
              <div><span className="text-xs font-medium text-gray-500">{t("sales.paymentStatus")}</span><p className="mt-1"><span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${paymentStatusColors[viewingOrder.paymentStatus] || ""}`}>{PAYMENT_STATUS_LABELS(t)[viewingOrder.paymentStatus] || viewingOrder.paymentStatus}</span></p></div>
              {(() => {
                const isCash = viewingOrder.paymentMethod === "CASH";
                const total = viewingOrder.total || 0;
                const tradeIn = viewingOrder.tradeInTotal || 0;
                const net = Math.max(0, total - tradeIn);
                const paid = Number(viewingOrder.paidAmount ?? (isCash ? net : 0));
                const returned = viewingOrder.approvedReturnTotal ?? 0;
                const remaining = salesInvoiceRemaining(net, paid, returned);
                return (
                  <div className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span>{t("ui.theInvoiceSPaymentAnd")}</span>
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs ${
                        isCash || remaining <= 0 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"
                      }`}>
                        {isCash ? t("ui.cashPaidInFull") : remaining <= 0 ? t("ui.creditPaidInFull") : t("ui.creditNotFullyPaid")}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="bg-white p-2 rounded-lg border border-slate-200">
                        <span className="text-slate-500 block">{t("ui.total")}</span>
                        <span className="font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(total) })}</span>
                      </div>
                      {tradeIn > 0 && (
                        <div className="bg-white p-2 rounded-lg border border-amber-200 text-amber-700">
                          <span className="block">{t("ui.tradeInDiscount")}</span>
                          <span className="font-bold">{t("ui.p1Egp_4", { p1: formatNumberAr(tradeIn) })}</span>
                        </div>
                      )}
                      <div className="bg-white p-2 rounded-lg border border-emerald-200 text-emerald-800">
                        <span className="block">{t("ui.amountPaid_2")}</span>
                        <span className="font-bold">{t("ui.p1Egp_2", { p1: formatNumberAr(paid) })}</span>
                      </div>
                      {returned > 0 && (
                        <div className="bg-white p-2 rounded-lg border border-slate-200">
                          <span className="text-slate-500 block">{t("ui.salesReturns")}</span>
                          <span className="font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(returned) })}</span>
                        </div>
                      )}
                      <div className={`p-2 rounded-lg border font-bold ${
                        remaining <= 0 ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-amber-100 border-amber-300 text-amber-950"
                      }`}>
                        <span className="block text-[11px] font-normal">{t("ui.remainingOnCredit")}</span>
                        <span>{remaining <= 0 ? t("ui.p1EgpNet", { p1: formatNumberAr(0) }) : t("ui.p1Egp", { p1: formatNumberAr(remaining) })}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div><span className="text-xs font-medium text-gray-500">{t("common.date")}</span><p className="mt-1 text-sm text-slate-900"><DateTimeCell value={viewingOrder.orderDate || viewingOrder.createdAt} /></p></div>
              {viewingOrder.engineer && <div><span className="text-xs font-medium text-gray-500">{t("ui.engineer_2")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.engineer.name}</p></div>}
              {viewingOrder.notes && <div className="md:col-span-2"><span className="text-xs font-medium text-gray-500">{t("common.notes")}</span><p className="mt-1 text-sm text-slate-900">{viewingOrder.notes}</p></div>}
            </div>
            {viewingOrder.items.length > 0 && (
              <div className="rounded-lg border border-gray-200 bg-slate-50 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-700">{t("sales.items")}</h3>
                <div className="overflow-x-auto">
                <table className="w-full min-w-[560px]">
                  <thead>
                    <tr>
                      <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.product")}</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.qty")}</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.unitPrice")}</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.discount")}</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.subtotal")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {viewingOrder.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2 text-sm">
                          {item.product.name}
                          {item.tradeInProduct && (
                            <div className="mt-2 rounded-lg border border-dashed border-amber-300 bg-amber-50 p-2">
                              <div className="flex items-center gap-2 text-xs text-amber-700">
                                <span>{t("ui.trade")}</span>
                                <span className="font-medium">{item.tradeInProduct.name}</span>
                                {item.tradeInProduct.brand && <span>({item.tradeInProduct.brand})</span>}
                                {item.tradeInValue > 0 && <span className="font-bold">{t("ui.p1Egp_7", { p1: formatNumberAr(item.tradeInValue) })}</span>}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-sm">{item.quantity}</td>
                        <td className="px-3 py-2 text-sm">{formatNumberAr(item.unitPrice)}</td>
                        <td className="px-3 py-2 text-sm">{item.discount > 0 ? formatNumberAr(item.discount) : "-"}</td>
                        <td className="px-3 py-2 text-sm font-medium">{formatNumberAr(item.quantity * item.unitPrice - item.discount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            )}
            {viewingOrder.tradeInItems && viewingOrder.tradeInItems.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <h3 className="mb-3 text-sm font-semibold text-amber-800">{t("ui.tradeInItemsReceivedFrom")}</h3>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px]">
                    <thead>
                      <tr>
                        <th className="px-3 py-2 text-start text-xs font-medium text-amber-900">{t("ui.item")}</th>
                        <th className="px-3 py-2 text-start text-xs font-medium text-amber-900">{t("ui.quantity")}</th>
                        <th className="px-3 py-2 text-start text-xs font-medium text-amber-900">{t("ui.unitValue_2")}</th>
                        <th className="px-3 py-2 text-start text-xs font-medium text-amber-900">{t("ui.total_3")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {viewingOrder.tradeInItems.map((line) => (
                        <tr key={line.id} className="text-sm text-slate-800">
                          <td className="px-3 py-2">
                            {line.product?.name || t("ui.tradeInItem")}
                            {line.serialNumber && <span className="block text-xs text-slate-500">S/N: {line.serialNumber}</span>}
                          </td>
                          <td className="px-3 py-2">{line.quantity}</td>
                          <td className="px-3 py-2">{t("ui.p1Egp_2", { p1: formatNumberAr(line.unitValue) })}</td>
                          <td className="px-3 py-2 font-semibold">{t("ui.p1Egp_2", { p1: formatNumberAr(line.quantity * line.unitValue) })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
              {/* A real link: the browser opens the print page itself, so no
                  popup call can be blocked or dropped on the way. */}
              <a
                href={`/print/sale/${encodeURIComponent(viewingOrder.id)}?format=invoice&lang=${locale === "en" ? "en" : "ar"}&dir=${dir}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 shadow-xs"
              >
                <Printer size={14} /> {t("ui.printTheInvoiceAndThe")}
              </a>
              <div className="flex flex-col items-end gap-1">
                <button
                  type="button"
                  onClick={() => setContractFor(viewingOrder)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                >
                  {t("contracts.createContractButton")}
                </button>
                <p className="max-w-xs text-end text-[11px] leading-4 text-slate-500">{t("contracts.createContractHint")}</p>
              </div>
            </div>
          </div>
        </FormModal>
      )}

      <ContractTypeChooser
        open={!!contractFor}
        onClose={() => setContractFor(null)}
        companyId={contractFor?.companyId}
        customerId={contractFor?.customerId}
        value={contractFor?.total}
      />

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none">
            <SearchInput value={search} onChange={setSearch} placeholder={t("sales.searchPlaceholder")} />
            {/* A filtered list has to say how much it found. */}
            <span className="mt-1 block text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: total })}</span>
          </div>
          <FilterSelect value={paymentFilter} onChange={(v) => { setPaymentFilter(v); setPage(1); }} options={Object.entries(PAYMENT_STATUS_LABELS(t)).map(([value, label]) => ({ value, label }))} allLabel={`${t("sales.paymentStatus")} — ${t("common.all")}`} className="md:w-40" />
          <FilterSelect value={typeFilter} onChange={(v) => { setTypeFilter(v); setPage(1); }} options={Object.entries(ORDER_TYPE_LABELS(t)).map(([value, label]) => ({ value, label }))} allLabel={`${t("sales.typeFilter")} — ${t("common.all")}`} className="md:w-40" />
          <DateRangeFilter from={dateFrom} to={dateTo} onFromChange={(v) => { setDateFrom(v); setPage(1); }} onToChange={(v) => { setDateTo(v); setPage(1); }} />
          {hasActiveFilters && (<button onClick={() => { setSearch(""); setPaymentFilter(""); setTypeFilter(""); setCompanyFilter(""); setDateFrom(""); setDateTo(""); }} className="text-sm text-gray-500 underline transition hover:text-gray-700">{t("common.resetFilters")}</button>)}
          <TablePrintButton page="sales" title={t("sales.title")} filename="sales" getRows={exportSales} />
          <div className="md:ms-auto mt-2 md:mt-0 flex gap-2"><RefreshButton onRefresh={refresh} refreshing={refreshing} /><ExportButton filename="sales-orders" getExport={exportSales} columnTypes={["text", "text", "text", "text", "text", "number", "number", "number", "number", "number", "number", "number", "number", "text", "text", "date"]} disabled={total === 0} /></div>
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
          <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="bg-gray-50">
                <tr>
                  <SortableTh label={t("sales.orderNumber")} field="invoiceNumber" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "invoiceNumber", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.customer")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.orderType")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.category")}</th>
                  <SortableTh label={t("sales.total")} field="total" current={sort} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "total", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.discount")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.paymentMethod")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("sales.paymentStatus")}</th>
                  <SortableTh label={t("common.date")} field="orderDate" current={sort} dateFields={["orderDate"]} className="px-4 py-3 text-start text-sm font-medium text-gray-500" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "orderDate", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                {paged.map((order) => {
                  const kind = orderKind(order);
                  const rowStyle = ORDER_KIND_STYLE[kind];
                  return (
                  <Fragment key={order.id}>
                    <tr className={`hover:bg-gray-50 ${rowStyle.row}`}>
                      <td className="px-4 py-3 text-sm font-medium">
                        <div className="flex items-center gap-2">
                          <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${rowStyle.dot}`} title={ORDER_KIND_LABEL(t)[kind]}></span>
                          {salesOrderReference(order)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm">{order.company?.name || companies.find(c => c.id === order.companyId)?.name || "—"}</td>
                      <td className="px-4 py-3 text-sm">{order.customer.name}</td>
                      <td className="px-4 py-3 text-sm">
                        <div className="flex flex-col gap-1">
                          <span>{ORDER_TYPE_LABELS(t)[order.orderType] || order.orderType}</span>
                          <span className={`inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${rowStyle.badge}`}>{ORDER_KIND_LABEL(t)[kind]}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {order.salesCategory ? (
                          <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">{order.salesCategory.name}</span>
                        ) : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {formatNumberAr(order.total)}
                        {order.tradeInTotal > 0 && (
                          <div className="text-xs text-amber-600">{t("ui.p1Egp_9", { p1: formatNumberAr(order.tradeInTotal) })}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm">{order.discount > 0 ? `${order.discount} (${order.discountType === "FIXED" ? t("sales.discountTypeFixed") : t("sales.discountTypePercent")})` : "-"}</td>
                      <td className="px-4 py-3 text-sm">
                        {(() => {
                          const isCash = order.paymentMethod === "CASH";
                          const total = order.total || 0;
                          const tradeIn = order.tradeInTotal || 0;
                          const net = Math.max(0, total - tradeIn);
                          const paid = Number(order.paidAmount ?? (isCash ? net : 0));
                          const remaining = salesInvoiceRemaining(net, paid, order.approvedReturnTotal);
                          const isSettled = isCash || remaining <= 0;
                          return (
                            <div className="space-y-0.5">
                              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                isSettled ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"
                              }`}>
                                {PAYMENT_METHOD_LABELS(t)[order.paymentMethod] || order.paymentMethod}
                                {isSettled ? t("ui.paid_5") : ""}
                              </span>
                              {!isSettled && (
                                <div className="text-[11px] font-medium text-amber-800">
                                  <span>{t("ui.remainingP1Egp", { p1: formatNumberAr(remaining) })}</span>
                                  {paid > 0 && <span className="text-gray-400 block text-[10px]">{t("ui.paidP1Egp", { p1: formatNumberAr(paid) })}</span>}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${paymentStatusColors[order.paymentStatus] || ""}`}>
                          {PAYMENT_STATUS_LABELS(t)[order.paymentStatus] || order.paymentStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm"><DateTimeCell value={order.orderDate || order.createdAt} /></td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button onClick={(e) => { e.stopPropagation(); setViewingOrder(order); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.view")}>
                            <Eye size={14} />{t("common.view")}
                          </button>
                          {canAct("sales", "edit") && (
                            <button onClick={(e) => { e.stopPropagation(); openEdit(order); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.edit")}>
                              <Pencil size={14} />{t("common.edit")}
                            </button>
                          )}
                          <PrintMenu type="sale" id={order.id} />
                          {order.items.length > 0 && (
                            <button onClick={() => setExpandedId(expandedId === order.id ? null : order.id)} className="text-blue-600 hover:underline text-xs">
                              {expandedId === order.id ? t("sales.hide") : `${order.items.length} ${t("sales.items")}`}
                            </button>
                          )}
                            {canAct("sales", "delete") && (
                              <RowAction label={t("common.delete")} icon={<Trash2 size={14} />} onClick={() => handleDelete(order)} tone="danger" />
                            )}
                        </div>
                      </td>
                    </tr>
                    {expandedId === order.id && (
                      <tr key={`${order.id}-items`}>
                        <td colSpan={11} className="px-4 py-3 bg-gray-50">
                          <div className="overflow-x-auto">
                          <table className="w-full min-w-[560px]">
                            <thead>
                              <tr>
                                <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.product")}</th>
                                <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.qty")}</th>
                                <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.unitPrice")}</th>
                                <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.discount")}</th>
                                <th className="px-3 py-2 text-start text-xs font-medium text-gray-500">{t("sales.subtotal")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {order.items.map((item) => (
                                <tr key={item.id}>
                                  <td className="px-3 py-2 text-sm">
                                    {item.product.name}
                                    {item.tradeInProduct && (
                                      <div className="mt-1 rounded-lg border border-dashed border-amber-300 bg-amber-50 p-1.5">
                                        <div className="flex items-center gap-1 text-[11px] text-amber-700">
                                          <span>{t("ui.trade")}</span>
                                          <span className="font-medium">{item.tradeInProduct.name}</span>
                                          {item.tradeInProduct.brand && <span>({item.tradeInProduct.brand})</span>}
                                          {item.tradeInValue > 0 && <span className="font-bold">- {formatNumberAr(item.tradeInValue)}</span>}
                                        </div>
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-sm">{item.quantity}</td>
                                  <td className="px-3 py-2 text-sm">{formatNumberAr(item.unitPrice)}</td>
                                  <td className="px-3 py-2 text-sm">{item.discount > 0 ? formatNumberAr(item.discount) : "-"}</td>
                                  <td className="px-3 py-2 text-sm">{formatNumberAr(item.quantity * item.unitPrice - item.discount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
          </>
        )}
      </div>

      <ProductFormModal
        key={showProductModal ? "open" : "closed"}
        open={showProductModal}
        onClose={() => {
          setShowProductModal(false);
          setActiveProductRowIdx(null);
        }}
        companies={companies}
        initialCompanyId={isIntercompanyProductAdd ? (interForm.fromCompanyId || interForm.toCompanyId || form.companyId) : form.companyId}
        onSuccess={(newProduct) => {
          setProducts((prev) => (prev.some((p) => p.id === newProduct.id) ? prev : [...prev, newProduct]));
          if (activeProductRowIdx !== null) {
            if (isIntercompanyProductAdd) {
              updateInterRow(activeProductRowIdx, { productId: newProduct.id });
            } else {
              const tier = itemRows[activeProductRowIdx]?.priceTier || defaultTier;
              const price = getProductTierPrice(newProduct, tier === "custom" ? defaultTier : tier);
              updateItemRow(activeProductRowIdx, {
                productId: newProduct.id,
                priceTier: tier,
                unitPrice: String(price),
              });
            }
          }
          toastSuccess(t("ui.theProductWasAddedAnd"));
        }}
      />

      <ImpactPreviewDialog
        open={impactLoading || Boolean(impactPreview) || Boolean(impactError) || impactShortfalls.length > 0}
        preview={impactPreview}
        loading={impactLoading}
        busy={impactBusy}
        error={impactError}
        shortfalls={impactShortfalls}
        onConfirmNegative={() => {
          if (impactBusy) return;
          // This only records the answer. The preview runs again with it, so the
          // card shows the real effect of selling below zero, and «تأكيد الحفظ»
          // stays the one button that writes the invoice.
          allowNegativeStockRef.current = true;
          setImpactShortfalls([]);
          void handleCreate();
        }}
        onCancel={() => {
          if (impactBusy) return;
          pendingSalePayload.current = null;
          setImpactPreview(null);
          setImpactError(null);
          setImpactShortfalls([]);
        }}
        onConfirm={() => {
          const payload = pendingSalePayload.current;
          if (!payload) return;
          confirmedSalePayload.current = payload;
          setImpactBusy(true);
          setImpactPreview(null);
          setImpactError(null);
          void handleCreate();
        }}
      />
    </div>
  );
}
