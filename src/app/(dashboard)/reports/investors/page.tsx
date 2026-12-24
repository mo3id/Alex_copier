"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatEgyptDateISO } from "@/lib/datetime";
import { useI18n } from "@/i18n/context";
import ReportView, { type ReportColumn, type ReportSummaryCard } from "@/components/reports/ReportView";
import { dateFormatter, moneyFormatter, numberFormatter } from "@/components/reports/format";
import { usePermissions } from "@/components/PermissionsProvider";
import { useConfirm, useToast } from "@/components/UIProvider";
import { notifyDataChanged } from "@/lib/data-events";
import { getEgyptDateTimeLocal } from "@/lib/datetime";
import { Plus, Save, Trash2, X } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import DateField from "@/components/DateField";

interface Row {
  id: string;
  cycleDate: string;
  totalProfit: number;
  distributions: Array<{ investor: string; monthlyProfit: number; amount: number }>;
}

interface InvestorOption {
  id: string;
  name: string;
  companyId: string | null;
  monthlyProfit: number;
  isActive: boolean;
  company?: { id: string; name: string; nameAr?: string | null } | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The distribution API computes the split server-side; this form is only the
 * missing screen around it. It previews the same split — every investor's share
 * of the profit in proportion to the monthly profit agreed with them — so the
 * person sees the amounts before saving.
 */
function DistributionForm() {
  const { t, locale } = useI18n();
  const { canAct } = usePermissions();
  const { success: toastSuccess, error: toastError } = useToast();
  const canAdd = canAct("investors", "add");

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [investors, setInvestors] = useState<InvestorOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [totalProfit, setTotalProfit] = useState("");
  const [cycleDate, setCycleDate] = useState(() => getEgyptDateTimeLocal().slice(0, 10));
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open || investors.length > 0) return;
    let cancelled = false;
    Promise.resolve().then(() => { if (!cancelled) setLoading(true); });
    fetch("/api/investors", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data: InvestorOption[]) => {
        if (!cancelled) setInvestors(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) toastError(t("common.error"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Intentionally keyed on the panel and the first load only: the toast helpers
    // and t() can be new function identities on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, investors.length]);

  const companies = useMemo(() => {
    const map = new Map<string, string>();
    for (const investor of investors) {
      if (!investor.companyId) continue;
      if (!map.has(investor.companyId)) {
        map.set(investor.companyId, investor.company?.nameAr || investor.company?.name || investor.companyId);
      }
    }
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [investors]);

  const activeInvestors = useMemo(
    () => investors.filter((investor) => investor.companyId === companyId && investor.isActive),
    [investors, companyId],
  );
  const monthlyTotal = round2(
    activeInvestors.reduce((sum, investor) => sum + Math.max(0, investor.monthlyProfit || 0), 0),
  );
  const profit = Number(totalProfit) || 0;
  const preview = useMemo(() => {
    const shares = activeInvestors
      .map((investor) => {
        const agreed = Math.max(0, investor.monthlyProfit || 0);
        return {
          id: investor.id,
          name: investor.name,
          monthlyProfit: agreed,
          amount: monthlyTotal > 0 ? round2((profit * agreed) / monthlyTotal) : 0,
        };
      })
      .filter((share) => share.amount > 0);
    const allocated = round2(shares.reduce((sum, share) => sum + share.amount, 0));
    if (shares.length > 0) {
      // Same rule as the server: the rounding piastres land on the last investor.
      shares[shares.length - 1].amount = round2(shares[shares.length - 1].amount + round2(profit - allocated));
    }
    return { shares, allocated: round2(allocated + round2(profit - allocated)) };
  }, [activeInvestors, profit, monthlyTotal]);

  const noMonthlyProfit = companyId !== "" && monthlyTotal <= 0;
  const canSubmit = companyId !== "" && profit > 0 && monthlyTotal > 0 && !saving;

  const reset = () => {
    setCompanyId("");
    setTotalProfit("");
    setCycleDate(getEgyptDateTimeLocal().slice(0, 10));
    setNotes("");
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const res = await fetch("/api/investors/distributions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          totalProfit: profit,
          cycleDate,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(data.error || t("common.error"));
        return;
      }
      toastSuccess(t("common.savedSuccessfully"));
      notifyDataChanged(["investors"]);
      setOpen(false);
      reset();
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  if (!canAdd) return null;

  return (
    <div className="mb-4">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700"
      >
        {open ? <X size={16} /> : <Plus size={16} />}
        {t("reports.distributeProfit")}
      </button>

      {open && (
        <div className="mt-3 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              <span>{t("common.company")}</span>
              <select
                value={companyId}
                onChange={(event) => setCompanyId(event.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
              >
                <option value="">{t("common.selectOption")}</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              <span>{t("reports.totalProfit")}</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={totalProfit}
                onChange={(event) => setTotalProfit(event.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              <span>{t("reports.cycleDate")}</span>
              <DateField
                value={cycleDate}
                onChange={(iso) => setCycleDate(iso)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              <span>{t("common.notes")}</span>
              <input
                type="text"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>

          {loading ? (
            <p className="mt-3 text-sm text-slate-500">{t("common.loading")}</p>
          ) : companyId ? (
            <div className="mt-3 overflow-x-auto rounded-xl border border-violet-200 bg-white">
              <div className="flex items-center justify-between border-b border-violet-100 px-3 py-2 text-xs font-semibold text-slate-600">
                <span>{t("reports.distributionPreview")}</span>
                <span>
                  {t("reports.monthlyProfitTotal")}: {moneyFormatter(monthlyTotal, locale)}
                </span>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-start">{t("reports.investor")}</th>
                    <th className="px-3 py-2 text-end">{t("ui.monthlyProfit")}</th>
                    <th className="px-3 py-2 text-end">{t("reports.amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.shares.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-3 py-3 text-center text-slate-500">
                        {t("common.noData")}
                      </td>
                    </tr>
                  ) : (
                    preview.shares.map((share) => (
                      <tr key={share.id} className="border-t border-slate-100">
                        <td className="px-3 py-2">{share.name}</td>
                        <td className="px-3 py-2 text-end">{moneyFormatter(share.monthlyProfit, locale)}</td>
                        <td className="px-3 py-2 text-end">{moneyFormatter(share.amount, locale)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              {noMonthlyProfit && (
                <p className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                  {t("reports.noMonthlyProfitToDistribute")}
                </p>
              )}
            </div>
          ) : null}

          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                reset();
              }}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save size={15} />
              {t("common.save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function InvestorDistributionPage() {
  const { t, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  // The investors screen shows each investor's agreed monthly profit; this
  // report only lists distributions that were actually recorded. Both numbers
  // are right, so the screen has to say what each one is instead of leaving
  // the reader to guess why 40,000 here and 0 there.
  const [agreedMonthly, setAgreedMonthly] = useState<number | null>(null);
  // Every investor, not only the ones a distribution cycle has touched: an
  // investor with capital and no cycle yet was invisible on this screen.
  const [register, setRegister] = useState<{
    id: string;
    name: string;
    investedAmount: number;
    monthlyProfit: number;
    isActive: boolean;
    company?: { name?: string | null; nameAr?: string | null } | null;
  }[]>([]);
  const [distributedByInvestor, setDistributedByInvestor] = useState<Record<string, { amount: number; cycles: number }>>({});
  useEffect(() => {
    let cancelled = false;
    fetch("/api/investors", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data: {
        id?: string;
        name?: string;
        investedAmount?: number | null;
        monthlyProfit?: number | null;
        isActive?: boolean;
        company?: { name?: string | null; nameAr?: string | null } | null;
      }[]) => {
        if (cancelled || !Array.isArray(data)) return;
        const total = data
          .filter((investor) => investor.isActive !== false)
          .reduce((sum, investor) => sum + Number(investor.monthlyProfit || 0), 0);
        setAgreedMonthly(Math.round(total * 100) / 100);
        setRegister(
          data
            .filter((investor) => Boolean(investor?.id && investor?.name))
            .map((investor) => ({
              id: String(investor.id),
              name: String(investor.name),
              investedAmount: Number(investor.investedAmount || 0),
              monthlyProfit: Number(investor.monthlyProfit || 0),
              isActive: investor.isActive !== false,
              company: investor.company ?? null,
            })),
        );
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // What each investor has actually been paid, read from the same cycles the
  // table below lists — summed by name because a distribution row carries the
  // name, and an investor with no cycle simply stays at zero.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/reports/investors", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { rows?: { distributions?: { investor: string; amount: number }[] }[] } | null) => {
        if (cancelled || !data || !Array.isArray(data.rows)) return;
        const totals: Record<string, { amount: number; cycles: number }> = {};
        for (const cycle of data.rows) {
          for (const distribution of cycle.distributions ?? []) {
            const key = String(distribution.investor ?? "").trim();
            if (!key) continue;
            const current = totals[key] ?? { amount: 0, cycles: 0 };
            totals[key] = { amount: Math.round((current.amount + Number(distribution.amount || 0)) * 100) / 100, cycles: current.cycles + 1 };
          }
        }
        setDistributedByInvestor(totals);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const columns = useCallback(
(): ReportColumn<Row>[] => [
      { key: "cycleDate", header: t("reports.cycleDate"), render: (r) => dateFormatter(r.cycleDate, locale), exportValue: (r) => formatEgyptDateISO(r.cycleDate), exportType: "date" },
      { key: "totalProfit", header: t("reports.totalProfit"), align: "end", render: (r) => moneyFormatter(r.totalProfit, locale), exportValue: (r) => r.totalProfit },
      {
        key: "investor",
        header: t("reports.investor"),
        render: (r) => (r.distributions.length ? r.distributions.map((d) => d.investor).join(t("ui.listSeparator")) : "—"),
        exportValue: (r) => r.distributions.map((d) => d.investor).join(" | "),
      },
      {
        key: "monthlyProfit",
        header: t("ui.monthlyProfit"),
        align: "end",
        render: (r) =>
          r.distributions.length
            ? r.distributions
                .map((d) => `${d.investor} ${moneyFormatter(d.monthlyProfit, locale)}`)
                .join(t("ui.listSeparator"))
            : "—",
        exportValue: (r) => r.distributions.map((d) => `${d.investor}:${d.monthlyProfit}`).join(" | "),
      },
      {
        key: "amount",
        header: t("reports.amount"),
        align: "end",
        render: (r) =>
          r.distributions.length
            ? r.distributions.map((d) => `${d.investor}: ${moneyFormatter(d.amount, locale)}`).join(" — ")
            : "—",
        exportValue: (r) => r.distributions.map((d) => `${d.investor}:${d.amount}`).join(" | "),
      },
      {
        // A cycle that was recorded by mistake had no way out of this screen:
        // the investor screen could delete one distribution at a time, but the
        // report — where the mistake is seen — offered nothing. The cycle's own
        // delete refuses once an investor has been paid out of it.
        key: "deleteCycle",
        header: t("ui.actions"),
        render: (r) =>
          r.distributions.length ? (
            <button
              type="button"
              title={t("ui.deleteTheDistribution")}
              aria-label={t("ui.deleteTheDistribution")}
              onClick={async () => {
                const ok = await confirmAction({
                  title: t("ui.deleteTheProfitDistribution"),
                  message: t("ui.areYouSureYouWant_13", { p1: moneyFormatter(r.totalProfit, locale) }),
                  confirmLabel: t("common.delete"),
                });
                if (!ok) return;
                const res = await fetch(`/api/investors/distributions/${r.id}`, { method: "DELETE" });
                const data = await res.json().catch(() => null);
                if (!res.ok) {
                  toastError(data?.error || t("common.error"));
                  return;
                }
                toastSuccess(t("ui.theDistributionWasDeleted"));
                notifyDataChanged(["investors"]);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"
            >
              <Trash2 size={12} />
              <span>{t("ui.deleteTheDistribution")}</span>
            </button>
          ) : (
            "—"
          ),
        exportValue: () => "",
      },
    ],
    [t, locale, confirmAction, toastSuccess, toastError],
  );

  const summary = useCallback(
    (rows: Row[]): ReportSummaryCard[] => {
      const totalProfit = rows.reduce((sum, r) => sum + r.totalProfit, 0);
      const distributed = rows.reduce(
        (sum, r) => sum + r.distributions.reduce((inner, d) => inner + d.amount, 0),
        0,
      );
      return [
        { label: t("reports.distributionCycles"), value: numberFormatter(rows.length, locale), accent: "bg-violet-50 text-violet-700" },
        { label: t("reports.totalProfit"), value: moneyFormatter(totalProfit, locale), accent: "bg-emerald-50 text-emerald-700" },
        { label: t("reports.amount"), value: moneyFormatter(distributed, locale), accent: "bg-blue-50 text-blue-700" },
      ];
    },
    [t, locale],
  );

  const registerRows = useMemo(() => {
    const sorted = [...register].sort((a, b) => {
      const companyA = a.company?.nameAr || a.company?.name || "";
      const companyB = b.company?.nameAr || b.company?.name || "";
      if (companyA !== companyB) return companyA.localeCompare(companyB, "ar");
      return a.name.localeCompare(b.name, "ar");
    });
    return sorted;
  }, [register]);

  const registerTotals = useMemo(() => {
    const capital = registerRows.reduce((sum, investor) => sum + investor.investedAmount, 0);
    const monthly = registerRows.reduce((sum, investor) => sum + investor.monthlyProfit, 0);
    const distributed = registerRows.reduce(
      (sum, investor) => sum + (distributedByInvestor[investor.name]?.amount ?? 0),
      0,
    );
    return {
      capital: Math.round(capital * 100) / 100,
      monthly: Math.round(monthly * 100) / 100,
      distributed: Math.round(distributed * 100) / 100,
    };
  }, [registerRows, distributedByInvestor]);

  // The register is the part of this report an accountant hands over: capital,
  // agreed monthly profit and what each investor was actually paid. It had no
  // print or export of its own, so the report was the only one of the ten that
  // could not leave the screen.
  const registerExport = () => ({
    headers: [
      t("reports.investor"),
      t("common.company"),
      t("investors.investedAmount"),
      t("ui.monthlyProfit"),
      t("reports.totalDistributed"),
      t("reports.distributionCycles"),
      t("common.status"),
    ],
    columnTypes: ["text", "text", "number", "number", "number", "number", "text"] as ("text" | "number" | "date" | "datetime")[],
    // The sheet names the company it was printed for, the period, and the day.
    meta: [
      // The register spans every investor on the page's scope, so it names that
      // scope rather than one company.
      { label: t("common.company"), value: t("reports.allCompanies") },
      { label: t("reports.period"), value: t("reports.allPeriods") },
      {
        label: t("reports.printDate"),
        value: new Date().toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
          timeZone: "Africa/Cairo",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
      },
    ],
    rows: registerRows.map((investor) => {
      const paid = distributedByInvestor[investor.name];
      return [
        investor.name,
        investor.company?.nameAr || investor.company?.name || "",
        String(investor.investedAmount),
        String(investor.monthlyProfit),
        String(paid?.amount ?? 0),
        String(paid?.cycles ?? 0),
        investor.isActive ? t("ui.active") : t("ui.inactive"),
      ];
    }),
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <TablePrintButton
          page="reports"
          title={t("reports.investorsRegister")}
          filename="investors-register"
          getRows={registerExport}
        />
        <ExportButton
          filename="investors-register"
          getExport={registerExport}
          columnTypes={["text", "text", "number", "number", "number", "number", "text"]}
          disabled={registerRows.length === 0}
        />
      </div>
      <DistributionForm />
      <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
        {t("reports.investorDistributionExplainer")}
        {agreedMonthly !== null && (
          <>
            {" "}
            {t("reports.agreedMonthlyProfit")}: <span className="font-bold">{moneyFormatter(agreedMonthly, locale)}</span>.
          </>
        )}
      </p>
      <div className="mb-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-800">{t("reports.investorsRegister")}</h2>
          <span className="text-xs text-slate-500">
            {numberFormatter(registerRows.length, locale)} {t("reports.investor")}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 text-start">{t("reports.investor")}</th>
                <th className="px-3 py-2 text-start">{t("common.company")}</th>
                <th className="px-3 py-2 text-end">{t("investors.investedAmount")}</th>
                <th className="px-3 py-2 text-end">{t("ui.monthlyProfit")}</th>
                <th className="px-3 py-2 text-end">{t("reports.totalDistributed")}</th>
                <th className="px-3 py-2 text-end">{t("reports.distributionCycles")}</th>
                <th className="px-3 py-2 text-center">{t("common.status")}</th>
              </tr>
            </thead>
            <tbody>
              {registerRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-3 text-center text-slate-500">
                    {t("common.noData")}
                  </td>
                </tr>
              ) : (
                registerRows.map((investor) => {
                  const paid = distributedByInvestor[investor.name];
                  return (
                    <tr key={investor.id} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-medium text-slate-800">{investor.name}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {investor.company?.nameAr || investor.company?.name || "—"}
                      </td>
                      <td className="px-3 py-2 text-end">{moneyFormatter(investor.investedAmount, locale)}</td>
                      <td className="px-3 py-2 text-end">{moneyFormatter(investor.monthlyProfit, locale)}</td>
                      <td className="px-3 py-2 text-end">{moneyFormatter(paid?.amount ?? 0, locale)}</td>
                      <td className="px-3 py-2 text-end">{numberFormatter(paid?.cycles ?? 0, locale)}</td>
                      <td className="px-3 py-2 text-center">
                        {investor.isActive ? t("ui.active") : t("ui.inactive")}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {registerRows.length > 0 && (
              <tfoot className="bg-slate-50 text-sm font-bold text-slate-800">
                <tr className="border-t border-slate-200">
                  <td className="px-3 py-2" colSpan={2}>{t("common.total")}</td>
                  <td className="px-3 py-2 text-end">{moneyFormatter(registerTotals.capital, locale)}</td>
                  <td className="px-3 py-2 text-end">{moneyFormatter(registerTotals.monthly, locale)}</td>
                  <td className="px-3 py-2 text-end">{moneyFormatter(registerTotals.distributed, locale)}</td>
                  <td className="px-3 py-2 text-end" />
                  <td className="px-3 py-2" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      <ReportView<Row>
      section="investors"
        endpoint="/api/reports/investors"
        title={t("reports.investorDistribution")}
        filename="investor-distribution"
        columns={columns}
        summary={summary}
        dateOf={(r) => r.cycleDate}
        refreshDeps={["investors"]}
        searchPlaceholder={`${t("common.search")} ${t("reports.investor")}...`}
        searchFields={(r) => [r.cycleDate, ...r.distributions.map((d) => d.investor)]}
      />
    </div>
  );
}
