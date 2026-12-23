"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Plus, Scale, Trash2 } from "lucide-react";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { useConfirm, useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { formatNumberByLocale, formatNumberAr } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";
import Pagination from "@/components/Pagination";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { Printer, Download } from "lucide-react";
import { exportRowsToCsv } from "@/lib/csv";

interface Suggestion {
  customersTotal: number;
  suppliersCount: number;
  stockValue: number;
  treasuries: Array<{ id: string; name: string; balance: number }>;
  customers: Array<{ id: string; name: string; code?: string | null; balance: number; ledger?: number }>;
  suppliers?: Array<{ id: string; name: string; ledger?: number }>;
}

interface StockItem {
  productId: string;
  warehouseId: string;
  quantity: string;
}

interface OpeningProduct {
  id: string;
  name: string;
  sku: string | null;
  purchasePrice: number | string | null;
}

interface OpeningWarehouse {
  id: string;
  name: string;
}

/** The account each side of the entry will use, as the company's chart names it. */
interface OpeningAccount {
  code: string;
  name: string;
}

interface OpeningAccounts {
  receivable: OpeningAccount | null;
  inventory: OpeningAccount | null;
  cash: OpeningAccount | null;
  payable: OpeningAccount | null;
  equity: OpeningAccount | null;
}

interface OpeningState {
  accounts: OpeningAccounts | null;
  alreadyPosted: boolean;
  existingEntries: number;
  suggested: Suggestion | null;
  products: OpeningProduct[];
  warehouses: OpeningWarehouse[];
}

const EMPTY_SUGGESTION: Suggestion = {
  customersTotal: 0,
  suppliersCount: 0,
  stockValue: 0,
  treasuries: [],
  customers: [],
};

/**
 * Opening balances for a company that starts mid-life.
 *
 * The screen shows what the cards, the shelves and the treasuries say today,
 * lets the accountant correct each figure, and shows the entry that will be
 * written before he confirms it — including the difference that lands on 3900
 * «أرصدة افتتاحية». Nothing is posted until he confirms, and a company that
 * already has opening balances is shown as done instead of being doubled.
 */
export default function OpeningBalancesPage() {
  const { t, locale } = useI18n();
  const confirmAction = useConfirm();
  const toast = useToast();

  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  // Reversing a posted opening entry is a write on the accounts page, so the
  // button follows the matrix instead of showing for every reader.
  const { canAct } = usePermissions();
  const canReverse = canAct("companies", "edit");
  const [companyId, setCompanyId] = useState("");
  const [state, setState] = useState<OpeningState>({ accounts: null, alreadyPosted: false, existingEntries: 0, suggested: null, products: [], warehouses: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  // One row per customer: an opening total leaves every customer card at zero
  // and the customer ledger can never equal 1100.
  const [customerLines, setCustomerLines] = useState<Record<string, string>>({});
  const [customerQuery, setCustomerQuery] = useState("");
  // The opening-balance form lists every customer in the company (2,400+), so the
  // two long lists page like every other table. The typed values live in their own
  // maps, so paging never loses an entry.
  const [customerPage, setCustomerPage] = useState(1);
  const [supplierPage, setSupplierPage] = useState(1);
  const PAGE_SIZE = 25;
  const [supplierLines, setSupplierLines] = useState<Record<string, string>>({});
  const [supplierQuery, setSupplierQuery] = useState("");
  const [reversing, setReversing] = useState(false);
  const [suppliersTotal, setSuppliersTotal] = useState("0");
  const [stockRows, setStockRows] = useState<StockItem[]>([]);
  // One cash figure per treasury, not one total: the entry posts a line per
  // treasury against the same cash account, and the accountant has to see which
  // till the books open with — a single typed total hid an overdrawn till.
  const [cashLines, setCashLines] = useState<Record<string, string>>({});
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setCompanies(data);
          // A page that opens with no company selected leaves its own print
          // button disabled, which reads as «the print does not work». The first
          // company is the one the tabs show, so it is the one the page starts
          // on (B8).
          setCompanyId((current) => current || data[0]?.id || "");
        }
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setDone(null);
    try {
      const res = await fetch(`/api/opening-balances?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState({ accounts: null, alreadyPosted: false, existingEntries: 0, suggested: null, products: [], warehouses: [] });
        toast.error(data?.error || t("openingBalances.loadFailed"));
        return;
      }
      const suggested: Suggestion = { ...EMPTY_SUGGESTION, ...(data?.suggested ?? {}) };
      setState({
        accounts: (data?.accounts ?? null) as OpeningAccounts | null,
        alreadyPosted: Boolean(data?.alreadyPosted),
        existingEntries: Number(data?.existingEntries ?? 0),
        suggested,
        products: Array.isArray(data?.products) ? data.products : [],
        warehouses: Array.isArray(data?.warehouses) ? data.warehouses : [],
      });
      setCustomerLines(
        Object.fromEntries(
          // The boxes start at zero: the screen posts a new opening entry, so
          // prefilling what the books already say would double it.
          (suggested.customers ?? []).map((customer) => [customer.id, "0"]),
        ),
      );
      // The shelves come in as quantities, so the stock figure is derived from
      // them and can never be typed to a number the stock report will not show.
      setStockRows(
        (Array.isArray(data?.stockItems) ? data.stockItems : []).map((row: { productId: string; warehouseId: string; quantity: number }) => ({
          productId: String(row.productId ?? ""),
          warehouseId: String(row.warehouseId ?? ""),
          quantity: String(row.quantity ?? ""),
        })),
      );
      setCashLines(
        Object.fromEntries(
          (suggested.treasuries ?? []).map((item) => [
            item.id,
            String(Math.round(Number(item.balance ?? 0) * 100) / 100),
          ]),
        ),
      );
      setSupplierLines(
        Object.fromEntries((suggested.suppliers ?? []).map((supplier) => [supplier.id, "0"])),
      );
    } catch {
      setState({ accounts: null, alreadyPosted: false, existingEntries: 0, suggested: null, products: [], warehouses: [] });
      toast.error(t("openingBalances.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [companyId, t, toast]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filteredCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return (state.suggested?.customers ?? []).filter(
      (customer) =>
        customer.name.toLowerCase().includes(q) || (customer.code ?? "").toLowerCase().includes(q),
    );
  }, [state.suggested, customerQuery]);
  const filteredSuppliers = useMemo(() => {
    const q = supplierQuery.trim().toLowerCase();
    return (state.suggested?.suppliers ?? []).filter((supplier) => supplier.name.toLowerCase().includes(q));
  }, [state.suggested, supplierQuery]);
  const customersTotalPages = Math.max(1, Math.ceil(filteredCustomers.length / PAGE_SIZE));
  const safeCustomerPage = Math.min(customerPage, customersTotalPages);
  const pagedCustomers = filteredCustomers.slice((safeCustomerPage - 1) * PAGE_SIZE, safeCustomerPage * PAGE_SIZE);
  const suppliersTotalPages = Math.max(1, Math.ceil(filteredSuppliers.length / PAGE_SIZE));
  const safeSupplierPage = Math.min(supplierPage, suppliersTotalPages);
  const pagedSuppliers = filteredSuppliers.slice((safeSupplierPage - 1) * PAGE_SIZE, safeSupplierPage * PAGE_SIZE);

  const priceById = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of state.products) map.set(product.id, Number(product.purchasePrice ?? 0));
    return map;
  }, [state.products]);

  const stockItems = useMemo(
    () =>
      stockRows
        .filter((row) => row.productId && row.warehouseId && Number.isInteger(Number(row.quantity)) && Number(row.quantity) > 0)
        .map((row) => ({ productId: row.productId, warehouseId: row.warehouseId, quantity: Number(row.quantity) })),
    [stockRows],
  );

  const stockValue = useMemo(
    () => Math.round(stockItems.reduce((sum, item) => sum + (priceById.get(item.productId) ?? 0) * item.quantity, 0) * 100) / 100,
    [stockItems, priceById],
  );

  const reverseOpening = useCallback(async () => {
    if (!companyId) return;
    const isEn = locale === "en";
    const ok = await confirmAction({
      title: isEn ? "Reverse the opening entry?" : "تعكس القيد الافتتاحي؟",
      message: isEn
        ? "The books keep both the original entry and its reversal, and every customer, supplier, treasury and shelf goes back to where it was."
        : "الدفاتر هتفضل فيها القيد الأصلى وقيد العكس، وكل عميل ومورد وخزينة وصنف هيرجعوا للى كانوا عليه.",
      confirmLabel: isEn ? "Reverse the entry" : "اعكس القيد",
    });
    if (!ok) return;
    setReversing(true);
    try {
      const response = await fetch("/api/opening-balances/reverse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(data?.code === "OPENING_STOCK_REVERSAL_BLOCKED"
          ? t("openingBalances.stockReversalBlocked")
          : data?.error ?? (isEn ? "The reversal did not go through." : "العكس متمّش."));
        return;
      }
      toast.success(isEn ? "The entry was reversed. Post the corrected numbers now." : "اتعكس القيد. سجّل الأرقام المصححة دلوقتى.");
      await load();
    } catch {
      toast.error(isEn ? "The reversal did not go through." : "العكس متمّش.");
    } finally {
      setReversing(false);
    }
  }, [companyId, confirmAction, load, locale, t, toast]);

  const numbers = useMemo(
    () => ({
      customers:
        Math.round(
          Object.values(customerLines).reduce((sum, value) => sum + (Number(value) || 0), 0) * 100,
        ) / 100,
      suppliers:
        Math.round(
          Object.values(supplierLines).reduce((sum, value) => sum + (Number(value) || 0), 0) * 100,
        ) / 100,
      stock: stockValue,
      cash:
        Math.round(
          Object.values(cashLines).reduce((sum, value) => sum + (Number(value) || 0), 0) * 100,
        ) / 100,
    }),
    [customerLines, supplierLines, stockValue, cashLines],
  );

  const debit = numbers.customers + numbers.stock + numbers.cash;
  const difference = Math.round((debit - numbers.suppliers) * 100) / 100;
  const money = (value: number) => formatNumberByLocale(Math.round(value * 100) / 100, locale);
  const customersTitle = locale === "en" ? "Customers — one line per customer" : "العملاء — عميل لكل سطر";
  const customersIntro =
    locale === "en"
      ? "Each customer's opening balance lands on his own card and his ledger, and the sum goes to 1100 as one entry. Only customers with an outstanding balance are listed; the total is added up, never typed."
      : "رصيد كل عميل بيتسجل على بطاقته وعلى دفتر العملاء، والمجموع بيتحط على 1100 فى قيد واحد. الجدول بيعرض العملاء اللى عليهم مديونية، والإجمالى بيتجمع لوحده ومش بيتكتب.";
  const customersHint = locale === "en" ? "Added up from the customer table below" : "بيتجمع من جدول العملاء تحت";
  const customersEmpty =
    locale === "en" ? "No customer has an outstanding balance in this company." : "مفيش عميل عليه مديونية فى الشركة دى.";
  const customersSearch = locale === "en" ? "Filter by name" : "فلترة بالاسم";
  const customerNameHead = locale === "en" ? "Customer" : "العميل";
  const supplierNameHead = locale === "en" ? "Supplier" : "المورد";
  const customerAmountHead = locale === "en" ? "Opening balance" : "الرصيد الافتتاحى";
  const customerLedgerHead = locale === "en" ? "Customer ledger today" : "دفتر العملاء حاليًا";
  const reverseTitle = locale === "en" ? "Reverse the opening entry?" : "تعكس القيد الافتتاحي؟";
  const reverseConfirm =
    locale === "en"
      ? "The books keep both the original entry and its reversal, and every customer, supplier, treasury and shelf goes back to where it was. After that the screen opens again so you can post the corrected numbers."
      : "الدفاتر هتفضل فيها القيد الأصلى وقيد العكس، وكل عميل ومورد وخزينة وصنف هيرجعوا للى كانوا عليه. وبعدها الشاشة هتفتح تانى عشان تسجل الأرقام المصححة.";
  const reverseButton = locale === "en" ? "Reverse and re-post" : "اعكس وأعد الترحيل";
  const reverseDone =
    locale === "en" ? "The entry was reversed. Post the corrected numbers now." : "اتعكس القيد. سجّل الأرقام المصححة دلوقتى.";
  const reverseFailed = locale === "en" ? "The reversal did not go through. Nothing changed." : "العكس متمّش. محصلش أى تغيير.";
  const suppliersTitle = locale === "en" ? "Suppliers — one line per supplier" : "الموردون — مورد لكل سطر";
  const suppliersIntro =
    locale === "en"
      ? "Each supplier's opening balance lands on his own ledger row, and the sum goes to 2001 as one entry."
      : "رصيد كل مورد بيتسجل على سطره فى دفتر الموردين، والمجموع بيتحط على 2001 فى قيد واحد.";
  const suppliersHint = locale === "en" ? "Added up from the supplier table below" : "بيتجمع من جدول الموردين تحت";
  const suppliersEmpty =
    locale === "en" ? "This company has no suppliers yet." : "الشركة دى مفيش فيها موردين لسه.";
  const cashTitle = locale === "en" ? "Cash — one line per treasury" : "النقدية — خزينة لكل سطر";
  const cashIntro =
    locale === "en"
      ? "Each treasury posts its own line to account 1001. An overdrawn till opens the books overdrawn instead of being rounded away."
      : "كل خزينة بتترحّل بسطر لوحدها على حساب 1001. الخزينة السالبة بتتسجل سالبة مش بتتشال.";
  const cashEmpty = locale === "en" ? "No treasuries for this company." : "مفيش خزائن للشركة دي.";
  const cashHint = locale === "en" ? "Sum of the treasuries below" : "مجموع الخزائن اللي تحت";
  // The label comes from the account the entry will actually post to, read from
  // the company's chart — not from a code typed into this file.
  const accountLabel = (role: keyof OpeningAccounts, fallbackCode: string) => {
    const account = state.accounts?.[role];
    const code = account?.code ?? fallbackCode;
    if (!account?.name) return locale === "en" ? `account ${code}` : `حساب ${code}`;
    return `${code} ${account.name}`;
  };

  const submit = async () => {
    if (!companyId) return;
    if (Math.abs(debit + numbers.suppliers) < 0.005) {
      toast.error(t("openingBalances.empty"));
      return;
    }
    const equitySide = difference >= 0 ? t("openingBalances.credit") : t("openingBalances.debit");
    const confirmed = await confirmAction({
      title: t("openingBalances.confirmTitle"),
      message:
        `${t("openingBalances.confirmIntro")}\n`
        + (Math.abs(numbers.customers) > 0.005
            ? `• ${t("openingBalances.customers")} — ${accountLabel("receivable", "1100")}: ${money(numbers.customers)}\n`
            : "")
        + (Math.abs(numbers.stock) > 0.005
            ? `• ${t("openingBalances.stock")} — ${accountLabel("inventory", "1200")}: ${money(numbers.stock)}\n`
            : "")
        + (state.suggested?.treasuries ?? [])
            .map(
              (treasury) =>
                `• ${treasury.name} — ${accountLabel("cash", "1001")}: ${money(Number(cashLines[treasury.id]) || 0)}\n`,
            )
            .join("")
        + (Math.abs(numbers.suppliers) > 0.005
            ? `• ${t("openingBalances.suppliers")} — ${accountLabel("payable", "2001")}: ${money(numbers.suppliers)}\n`
            : "")
        + (Math.abs(difference) > 0.005
            ? `• ${t("openingBalances.equity")} — ${accountLabel("equity", "3900")}: ${money(Math.abs(difference))} ${equitySide}\n`
            : "")
        + `${t("openingBalances.confirmDate")}: ${date}`
        + (state.existingEntries > 0
          ? `\n\n⚠️ ${t("openingBalances.existingEntriesWarning").replace("{count}", String(state.existingEntries)).replace("{amount}", money(Math.abs(debit - numbers.suppliers)))}`
          : ""),
      confirmLabel: t("openingBalances.post"),
    });
    if (!confirmed) return;

    setBusy(true);
    try {
      const res = await fetch("/api/opening-balances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          date,
          customersTotal: numbers.customers,
          customerLines: Object.entries(customerLines)
            .map(([customerId, value]) => ({ customerId, amount: Number(value) || 0 }))
            .filter((line) => line.amount !== 0),
          supplierLines: Object.entries(supplierLines)
            .map(([supplierId, value]) => ({ supplierId, amount: Number(value) || 0 }))
            .filter((line) => line.amount !== 0),
          suppliersTotal: numbers.suppliers,
          stockValue: numbers.stock,
          cashTotal: numbers.cash,
          cashLines: (state.suggested?.treasuries ?? []).map((treasury) => ({
            treasuryId: treasury.id,
            amount: Number(cashLines[treasury.id]) || 0,
          })),
          stockItems,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("openingBalances.postFailed"));
        return;
      }
      setDone(String(data?.entryId ?? ""));
      setState((current) => ({ ...current, alreadyPosted: true }));
      toast.success(t("openingBalances.posted"));
    } catch {
      toast.error(t("openingBalances.postFailed"));
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, value: string, onChange: (value: string) => void, hint?: string) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input
        type="number"
        step="0.01"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
      />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );

  // الأرصدة المقترحة زي ما هي على الشاشة، في قائمة واحدة: الطباعة والتصدير
  // بيقروا منها الاتنين، فمستحيل يختلفوا.
  const proposedLines = () => {
    const lines: Array<{ section: string; label: string; value: number }> = [];
    for (const customer of state.suggested?.customers ?? []) {
      lines.push({ section: "العملاء", label: customer.name, value: Number(customerLines[customer.id] ?? 0) || 0 });
    }
    for (const supplier of state.suggested?.suppliers ?? []) {
      lines.push({ section: "الموردون", label: supplier.name, value: Number(supplierLines[supplier.id] ?? 0) || 0 });
    }
    for (const row of stockRows ?? []) {
      const product = state.products.find((item) => item.id === row.productId);
      const warehouse = state.warehouses.find((item) => item.id === row.warehouseId);
      lines.push({
        section: "المخزون",
        label: `${product?.name ?? row.productId} — ${warehouse?.name ?? ""}`,
        value: Number(row.quantity) || 0,
      });
    }
    for (const treasury of state.suggested?.treasuries ?? []) {
      lines.push({ section: "النقدية والخزائن", label: treasury.name, value: Number(cashLines[treasury.id] ?? 0) || 0 });
    }
    return lines;
  };

  const companyLabel = companies.find((company) => company.id === companyId)?.nameAr
    || companies.find((company) => company.id === companyId)?.name
    || "";

  // ورقة مراجعة قبل الترحيل: الأرصدة المقترحة لكل بند زي ما هي على الشاشة،
  // بتوقيع المراجع — عشان تتعتمد على ورق قبل ما تتسجل في الدفاتر.
  const printProposed = async () => {
    const rows: string[][] = [];
    let currentSection = "";
    for (const line of proposedLines()) {
      if (line.section !== currentSection) {
        currentSection = line.section;
        rows.push([`— ${line.section} —`, ""]);
      }
      rows.push([line.label, formatNumberByLocale(line.value, locale)]);
    }

    await printHtmlDocument(
      buildPrintTable("ورقة مراجعة الأرصدة الافتتاحية", ["البيان", "الرصيد المقترح"], rows, locale, [
        { label: t("ui.company"), value: companyLabel },
        { label: "تاريخ الترحيل", value: date },
        { label: "قيمة المخزون", value: formatNumberByLocale(stockValue, locale) },
        { label: "توقيع المراجع", value: "____________________" },
      ]),
      "الأرصدة الافتتاحية",
    );
  };

  // تصدير CSV بنفس أعمدة الشاشة وبأرقام لاتينية: الترويسة مرة واحدة، والملف
  // بيفتح في إكسل بالعربي صح، والبنود هي اللي على الشاشة بالظبط.
  const exportProposedCsv = () => {
    const lines = proposedLines();
    if (!lines.length) {
      toast.error("مفيش بنود للتصدير — اختار شركة فيها أرصدة مقترحة الأول.");
      return;
    }
    const money = (value: number) => String(Math.round(value * 100) / 100);
    exportRowsToCsv(
      `الأرصدة-الافتتاحية-${companyLabel || "شركة"}-${date}`,
      ["القسم", "البيان", "الرصيد المقترح"],
      lines.map((line) => [line.section, line.label, money(line.value)]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">{t("openingBalances.title")}</h1>
          <p className="mt-1 text-sm text-slate-600">{t("openingBalances.subtitle")}</p>
        </div>
        <Link href="/accounts" className="inline-flex items-center gap-2 text-sm text-sky-700 hover:underline">
          <ArrowRight size={16} />
          {t("openingBalances.back")}
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <CompanyTabs companies={companies} value={companyId} onChange={setCompanyId} showAll={false} />
        <button
          type="button"
          onClick={() => void printProposed()}
          disabled={!companyId}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
        >
          <Printer size={15} /> طباعة الأرصدة المقترحة
        </button>
        <button
          type="button"
          onClick={exportProposedCsv}
          disabled={!companyId}
          className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
        >
          <Download size={15} /> تصدير CSV
        </button>
      </div>

      {!companyId ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {t("openingBalances.pickCompany")}
        </div>
      ) : loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{t("common.loading")}</div>
      ) : state.alreadyPosted ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-800">
          {t("openingBalances.alreadyPosted")}
          {done && <div className="mt-2 font-mono text-xs opacity-70">{done}</div>}
          {canReverse && (
          <button
            type="button"
            onClick={reverseOpening}
            disabled={reversing}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
          >
            {reversing ? t("common.loading") : reverseButton}
          </button>
          )}
          <p className="mt-2 text-xs text-emerald-700">{reverseConfirm}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">
            <div className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">{t("openingBalances.customers")}</span>
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                {money(numbers.customers)}
              </div>
              <span className="mt-1 block text-xs text-slate-500">{customersHint}</span>
            </div>
            <div className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">{t("openingBalances.stock")}</span>
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                {money(numbers.stock)}
              </div>
              <span className="mt-1 block text-xs text-slate-500">{t("openingBalances.stockDerived")}</span>
            </div>
            <div className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">{t("openingBalances.cash")}</span>
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                {money(numbers.cash)}
              </div>
              <span className="mt-1 block text-xs text-slate-500">{cashHint}</span>
            </div>
            <div className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">{t("openingBalances.suppliers")}</span>
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                {money(numbers.suppliers)}
              </div>
              <span className="mt-1 block text-xs text-slate-500">{suppliersHint}</span>
            </div>
            <label className="block sm:col-span-2 xl:col-span-1">
              <span className="mb-1 block text-sm font-medium text-slate-700">{t("openingBalances.date")}</span>
              <input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-1 text-sm font-semibold text-slate-700">{suppliersTitle}</div>
            <p className="mb-3 text-xs text-slate-500">{suppliersIntro}</p>
            {(state.suggested?.suppliers ?? []).length === 0 ? (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{suppliersEmpty}</div>
            ) : (
              <>
                <input
                  value={supplierQuery}
                  onChange={(event) => setSupplierQuery(event.target.value)}
                  placeholder={customersSearch}
                  className="mb-2 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm focus:border-sky-500 focus:outline-none sm:w-64"
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        {/* The supplier table carried the customer heading:
                            «العميل» over a list of suppliers. */}
                        <th className="py-2 text-start font-medium">{supplierNameHead}</th>
                        <th className="py-2 text-start font-medium">{customerAmountHead}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedSuppliers.map((supplier) => (
                          <tr key={supplier.id} className="border-b border-slate-100">
                            <td className="w-full py-2 pe-2">
                              <div className="truncate text-slate-700" title={supplier.name}>
                                {supplier.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {locale === "en" ? "Supplier ledger today" : "دفتر الموردين حاليًا"}:{" "}
                                <span dir="ltr">{formatNumberAr(Math.round(Number(supplier.ledger ?? 0)))}</span>
                              </div>
                            </td>
                            <td className="py-2 pe-2">
                              <input
                                type="number"
                                step="0.01"
                                value={supplierLines[supplier.id] ?? "0"}
                                onChange={(event) =>
                                  setSupplierLines((current) => ({ ...current, [supplier.id]: event.target.value }))
                                }
                                className="w-32 rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums focus:border-sky-500 focus:outline-none"
                                aria-label={`${supplier.name} — 2001`}
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  currentPage={safeSupplierPage}
                  totalPages={suppliersTotalPages}
                  onPageChange={setSupplierPage}
                  totalItems={filteredSuppliers.length}
                  pageSize={PAGE_SIZE}
                  showSummaryWhenSinglePage
                />
              </>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-1 text-sm font-semibold text-slate-700">{customersTitle}</div>
            <p className="mb-3 text-xs text-slate-500">{customersIntro}</p>
            {(state.suggested?.customers ?? []).length === 0 ? (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{customersEmpty}</div>
            ) : (
              <>
                <input
                  value={customerQuery}
                  onChange={(event) => setCustomerQuery(event.target.value)}
                  placeholder={customersSearch}
                  className="mb-2 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm focus:border-sky-500 focus:outline-none sm:w-64"
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 text-start font-medium">{customerNameHead}</th>
                        <th className="py-2 text-start font-medium">{customerAmountHead}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCustomers.map((customer) => (
                          <tr key={customer.id} className="border-b border-slate-100">
                            <td className="w-full py-2 pe-2">
                              <div className="truncate text-slate-700" title={customer.name}>
                                {customer.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {customerLedgerHead}:{" "}
                                <span dir="ltr">{formatNumberAr(Math.round(Number(customer.ledger ?? 0)))}</span>
                              </div>
                            </td>
                            <td className="py-2 pe-2">
                              <input
                                type="number"
                                step="0.01"
                                value={customerLines[customer.id] ?? "0"}
                                onChange={(event) =>
                                  setCustomerLines((current) => ({ ...current, [customer.id]: event.target.value }))
                                }
                                className="w-32 rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums focus:border-sky-500 focus:outline-none"
                                aria-label={`${customer.name} — 1100`}
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  currentPage={safeCustomerPage}
                  totalPages={customersTotalPages}
                  onPageChange={setCustomerPage}
                  totalItems={filteredCustomers.length}
                  pageSize={PAGE_SIZE}
                  showSummaryWhenSinglePage
                />
              </>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-1 text-sm font-semibold text-slate-700">{cashTitle}</div>
            <p className="mb-3 text-xs text-slate-500">{cashIntro}</p>
            {(state.suggested?.treasuries ?? []).length === 0 ? (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{cashEmpty}</div>
            ) : (
              <div className="space-y-2">
                {(state.suggested?.treasuries ?? []).map((treasury) => (
                  <div key={treasury.id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-2 last:border-0">
                    <span className="flex-1 text-sm font-medium text-slate-700">{treasury.name}</span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-500" dir="ltr">
                      1001
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      value={cashLines[treasury.id] ?? "0"}
                      onChange={(event) =>
                        setCashLines((current) => ({ ...current, [treasury.id]: event.target.value }))
                      }
                      className="w-32 rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums focus:border-sky-500 focus:outline-none"
                      aria-label={`${treasury.name} — 1001`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-1 text-sm font-semibold text-slate-700">{t("openingBalances.stockTitle")}</div>
            <p className="mb-3 text-xs text-slate-500">{t("openingBalances.stockIntro")}</p>
            {state.products.length === 0 || state.warehouses.length === 0 ? (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                {state.products.length === 0 ? t("openingBalances.noProducts") : t("openingBalances.noWarehouses")}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 text-start font-medium">{t("openingBalances.product")}</th>
                        <th className="py-2 text-start font-medium">{t("openingBalances.warehouse")}</th>
                        <th className="py-2 text-start font-medium">{t("openingBalances.quantity")}</th>
                        <th className="py-2 text-start font-medium">{t("openingBalances.rowValue")}</th>
                        <th className="py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {stockRows.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-3 text-center text-xs text-slate-500">
                            {t("openingBalances.stockEmpty")}
                          </td>
                        </tr>
                      )}
                      {stockRows.map((row, index) => (
                        <tr key={`${row.warehouseId}-${row.productId}-${index}`} className="border-b border-slate-100">
                          <td className="py-2 pe-2">
                            <select
                              value={row.productId}
                              onChange={(event) =>
                                setStockRows((rows) => rows.map((r, i) => (i === index ? { ...r, productId: event.target.value } : r)))
                              }
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                            >
                              <option value="">{t("openingBalances.pickProduct")}</option>
                              {state.products.map((product) => (
                                <option key={product.id} value={product.id}>
                                  {product.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 pe-2">
                            <select
                              value={row.warehouseId}
                              onChange={(event) =>
                                setStockRows((rows) => rows.map((r, i) => (i === index ? { ...r, warehouseId: event.target.value } : r)))
                              }
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                            >
                              <option value="">{t("openingBalances.pickWarehouse")}</option>
                              {state.warehouses.map((warehouse) => (
                                <option key={warehouse.id} value={warehouse.id}>
                                  {warehouse.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 pe-2">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={row.quantity}
                              onChange={(event) =>
                                setStockRows((rows) => rows.map((r, i) => (i === index ? { ...r, quantity: event.target.value } : r)))
                              }
                              className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                            />
                          </td>
                          <td className="py-2 pe-2 text-xs text-slate-600">
                            {money((priceById.get(row.productId) ?? 0) * (Number(row.quantity) || 0))}
                          </td>
                          <td className="py-2 text-end">
                            <button
                              type="button"
                              onClick={() => setStockRows((rows) => rows.filter((_, i) => i !== index))}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              aria-label={t("openingBalances.removeRow")}
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  onClick={() => setStockRows((rows) => [...rows, { productId: "", warehouseId: state.warehouses[0]?.id ?? "", quantity: "" }])}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus size={14} />
                  {t("openingBalances.addRow")}
                </button>
              </>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700">
              <Scale size={16} />
              {t("openingBalances.preview")}
            </div>
            <table className="w-full text-sm">
              <tbody>
                <tr className="border-b border-slate-100">
                  <td className="py-2">{t("openingBalances.customers")}</td>
                  <td className="py-2 text-end">{money(numbers.customers)}</td>
                  <td className="py-2 text-end text-slate-400">—</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className="py-2">{t("openingBalances.stock")}</td>
                  <td className="py-2 text-end">{money(numbers.stock)}</td>
                  <td className="py-2 text-end text-slate-400">—</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className="py-2">{t("openingBalances.cash")}</td>
                  <td className="py-2 text-end">{money(numbers.cash)}</td>
                  <td className="py-2 text-end text-slate-400">—</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className="py-2">{t("openingBalances.suppliers")}</td>
                  <td className="py-2 text-end text-slate-400">—</td>
                  <td className="py-2 text-end">{money(numbers.suppliers)}</td>
                </tr>
                <tr className="bg-slate-50 font-semibold">
                  <td className="py-2">{t("openingBalances.equity")}</td>
                  <td className="py-2 text-end">{difference < 0 ? money(Math.abs(difference)) : "—"}</td>
                  <td className="py-2 text-end">{difference >= 0 ? money(Math.abs(difference)) : "—"}</td>
                </tr>
                <tr className="font-bold text-slate-800">
                  <td className="py-2">{t("openingBalances.total")}</td>
                  <td className="py-2 text-end">{money(debit)}</td>
                  <td className="py-2 text-end">{money(debit)}</td>
                </tr>
              </tbody>
            </table>
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="mt-4 rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
            >
              {busy ? t("common.saving") : t("openingBalances.post")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
