"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Scale } from "lucide-react";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { useConfirm, useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { formatNumberByLocale } from "@/lib/format-number";

interface Suggestion {
  customersTotal: number;
  suppliersCount: number;
  stockValue: number;
  treasuries: Array<{ id: string; name: string; balance: number }>;
}

interface OpeningState {
  alreadyPosted: boolean;
  suggested: Suggestion | null;
}

const EMPTY_SUGGESTION: Suggestion = {
  customersTotal: 0,
  suppliersCount: 0,
  stockValue: 0,
  treasuries: [],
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
  const [companyId, setCompanyId] = useState("");
  const [state, setState] = useState<OpeningState>({ alreadyPosted: false, suggested: null });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const [customersTotal, setCustomersTotal] = useState("0");
  const [suppliersTotal, setSuppliersTotal] = useState("0");
  const [stockValue, setStockValue] = useState("0");
  const [cashTotal, setCashTotal] = useState("0");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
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
        setState({ alreadyPosted: false, suggested: null });
        toast.error(data?.error || t("openingBalances.loadFailed"));
        return;
      }
      const suggested: Suggestion = { ...EMPTY_SUGGESTION, ...(data?.suggested ?? {}) };
      setState({ alreadyPosted: Boolean(data?.alreadyPosted), suggested });
      setCustomersTotal(String(suggested.customersTotal ?? 0));
      setStockValue(String(suggested.stockValue ?? 0));
      const cash = (suggested.treasuries ?? []).reduce((sum, item) => sum + Number(item.balance ?? 0), 0);
      setCashTotal(String(Math.round(cash * 100) / 100));
      setSuppliersTotal("0");
    } catch {
      setState({ alreadyPosted: false, suggested: null });
      toast.error(t("openingBalances.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [companyId, t, toast]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const numbers = useMemo(
    () => ({
      customers: Number(customersTotal) || 0,
      suppliers: Number(suppliersTotal) || 0,
      stock: Number(stockValue) || 0,
      cash: Number(cashTotal) || 0,
    }),
    [customersTotal, suppliersTotal, stockValue, cashTotal],
  );

  const debit = numbers.customers + numbers.stock + numbers.cash;
  const difference = Math.round((debit - numbers.suppliers) * 100) / 100;
  const money = (value: number) => formatNumberByLocale(Math.round(value * 100) / 100, locale);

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
        + `• ${t("openingBalances.customers")}: ${money(numbers.customers)}\n`
        + `• ${t("openingBalances.stock")}: ${money(numbers.stock)}\n`
        + `• ${t("openingBalances.cash")}: ${money(numbers.cash)}\n`
        + `• ${t("openingBalances.suppliers")}: ${money(numbers.suppliers)}\n`
        + `• ${t("openingBalances.equity")}: ${money(Math.abs(difference))} ${equitySide}\n`
        + `${t("openingBalances.confirmDate")}: ${date}`,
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
          suppliersTotal: numbers.suppliers,
          stockValue: numbers.stock,
          cashTotal: numbers.cash,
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

      <CompanyTabs companies={companies} value={companyId} onChange={setCompanyId} />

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
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">
            {field(t("openingBalances.customers"), customersTotal, setCustomersTotal, t("openingBalances.customersHint"))}
            {field(t("openingBalances.stock"), stockValue, setStockValue, t("openingBalances.stockHint"))}
            {field(t("openingBalances.cash"), cashTotal, setCashTotal, t("openingBalances.cashHint"))}
            {field(t("openingBalances.suppliers"), suppliersTotal, setSuppliersTotal, t("openingBalances.suppliersHint"))}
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
