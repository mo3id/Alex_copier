"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Download, Printer, X } from "lucide-react";
import { exportRowsToXlsx } from "@/lib/xlsx";
import { useToast } from "@/components/UIProvider";
import { UNASSIGNED_PART_KEY, type CustomerStatement, type StatementPart } from "@/lib/statement-parts";
import { formatNumberByLocale } from "@/lib/format-number";
import { SELECT_PANEL_Z } from "@/lib/select-keyboard";
import {
  printDate,
  printInteger,
  printLabels,
  printMoney,
  printNumber,
  printText,
  renderPrintDocument,
  type PrintCell,
  type PrintColumn,
  type PrintLang,
  type PrintMetaField,
  type PrintSummaryField,
} from "@/lib/print-layout";
import { useI18n, type TFn } from "@/i18n/context";

const TYPE_AR = (t: TFn): Record<string, string> => ({
  SALE: t("ui.invoice"),
  CASH_RECEIPT: t("ui.cashCollection"),
  PAYMENT: t("ui.payment_3"),
  RETURN: t("ui.return"),
  TRADE_IN: t("ui.trade_2"),
  CONTRACT_COLLECTION: t("contracts.contractCollection"),
  SALE_COLLECTION: t("statement.saleCollection"),
  SETTLEMENT: t("ui.settlement"),
});

const dateText = (v: string) => new Date(v).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" });

const partLabel = (part: StatementPart, t: TFn) =>
  part.kind === "UNASSIGNED" ? t("ui.noCompany") : part.companyName ?? t("ui.company");

interface Props {
  customerId: string;
  customerName: string;
  onClose: () => void;
}

/**
 * The customer statement, on the shared print layout.
 *
 * The company block is the identity of the company the statement is issued for,
 * taken from its own record; a consolidated statement over several companies
 * has no single issuer, so it names the companies in the meta instead. Figures
 * are the ones on screen, printed as they are: nothing is recomputed here.
 */
export function buildCustomerStatementPrintHtml(
  data: CustomerStatement,
  selectedCount: number,
  selectionLabel: string,
  locale: string,
): string {
  const lang: PrintLang = locale === "en" ? "en" : "ar";
  const labels = printLabels(lang);
  const label = (key: string) => printText(lang, key);

  // The type is a label, not data: it follows the reader's language like the
  // column headers do, and never prints the stored code.
  const typeLabel = (type: string): string => {
    const key = {
      SALE: "ui.invoice",
      CASH_RECEIPT: "ui.cashCollection",
      PAYMENT: "ui.payment_3",
      RETURN: "ui.return",
      TRADE_IN: "ui.trade_2",
      CONTRACT_COLLECTION: "contracts.contractCollection",
      SALE_COLLECTION: "statement.saleCollection",
      SETTLEMENT: "ui.settlement",
    }[type];
    return key ? printText(lang, key) : type;
  };

  const companies = data.companies ?? [];
  /**
   * The letterhead. A consolidated statement still belongs to the office it is
   * issued from, so the first company's record is printed as the header and the
   * other companies are named under it — a sheet with no company block at all
   * is not a document anyone can file.
   */
  const issuer = companies.length > 0 ? companies[0] : null;

  /**
   * A customer can run on several companies. On a consolidated statement the
   * running balance is the total across all of them, so a line without its
   * company is unreadable for whoever checks it later: the column appears as
   * soon as more than one company has movements.
   */
  const statementCompanies = (data.parts ?? []).filter((part) => part.kind === "COMPANY");
  const showCompanyColumn = statementCompanies.length > 1;
  const companyNameOf = (id: string | null | undefined) =>
    statementCompanies.find((part) => part.companyId === id)?.companyName ?? printText(lang, "ui.noCompany");

  const columns: PrintColumn[] = [
    { label: label("print.colIndex"), align: "center", width: "9mm", nowrap: true },
    { label: label("print.colDate"), align: "start", width: "20mm", nowrap: true },
    { label: label("print.colDocType"), align: "start", width: "26mm" },
    { label: label("print.colDocNumber"), align: "start", width: "27mm", nowrap: true },
    ...(showCompanyColumn ? [{ label: label("print.companyLabel"), align: "start" as const, width: "28mm" }] : []),
    { label: label("print.colDetails"), align: "start" },
    { label: `${label("print.colDebit")} (${labels.egp})`, align: "end", width: "21mm" },
    { label: `${label("print.colCredit")} (${labels.egp})`, align: "end", width: "21mm" },
    { label: `${label("print.colRunning")} (${labels.egp})`, align: "end", width: "26mm" },
    ...(showCompanyColumn
      ? [{ label: `${label("print.colRunning")} — ${label("print.companyLabel")} (${labels.egp})`, align: "end" as const, width: "30mm" }]
      : []),
  ];

  // A consolidated statement mixes companies; the running balance on screen is
  // the total across them, so the sheet carries the balance inside each company
  // as well — otherwise "how much does he owe this company" is unanswerable.
  const runningByCompany = new Map<string, number>();
  const companyRunning = data.rows.map((row) => {
    const key = row.companyId ?? "";
    const next = (runningByCompany.get(key) ?? 0) + (Number(row.debit) || 0) - (Number(row.credit) || 0);
    runningByCompany.set(key, next);
    return next;
  });

  // The opening balance is a line of the statement, not a footnote: without it
  // the running balance starts from nothing and the sheet disagrees with the
  // customer's card for no visible reason.
  const openingLabel = label("print.openingBalance") === "print.openingBalance" ? "رصيد افتتاحي" : label("print.openingBalance");
  const openingRow: PrintCell[] = [
    { text: "—", align: "center", muted: true },
    { text: "—", align: "start" },
    { text: openingLabel, align: "start" },
    { text: "", align: "start" },
    ...(showCompanyColumn ? [{ text: "", align: "start" as const }] : []),
    { text: openingLabel, align: "start" },
    { text: data.openingBalance > 0 ? printNumber(data.openingBalance, lang) : "—", align: "end" },
    { text: data.openingBalance < 0 ? printNumber(Math.abs(data.openingBalance), lang) : "—", align: "end" },
    { text: printNumber(data.openingBalance, lang), align: "end", strong: true },
    ...(showCompanyColumn ? [{ text: "", align: "end" as const }] : []),
  ];
  const openingRows: PrintCell[][] = data.openingBalance !== 0 ? [openingRow] : [];

  const rows: PrintCell[][] = [...openingRows, ...data.rows.map((row, index) => [
    { text: printInteger(index + 1, lang), align: "center", muted: true },
    { text: printDate(row.date, lang), align: "start" },
    { text: typeLabel(row.type), align: "start" },
    { text: row.ref ?? "", align: "start" },
    ...(showCompanyColumn ? [{ text: companyNameOf(row.companyId), align: "start" as const }] : []),
    { text: row.description ?? "", align: "start" },
    { text: row.debit > 0 ? printNumber(row.debit, lang) : "—", align: "end" },
    { text: row.credit > 0 ? printNumber(row.credit, lang) : "—", align: "end" },
    { text: printNumber(row.balance, lang), align: "end", strong: true },
    ...(showCompanyColumn ? [{ text: printNumber(companyRunning[index] ?? 0, lang), align: "end" as const }] : []),
  ] as PrintCell[])];

  const totalDebit = data.rows.reduce((sum, row) => sum + (Number(row.debit) || 0), 0);
  const totalCredit = data.rows.reduce((sum, row) => sum + (Number(row.credit) || 0), 0);
  const totals: PrintCell[] = [
    { text: labels.total, align: "start", strong: true, span: showCompanyColumn ? 6 : 5 },
    { text: printNumber(totalDebit, lang), align: "end", strong: true },
    { text: printNumber(totalCredit, lang), align: "end", strong: true },
    { text: printNumber(data.closingBalance, lang), align: "end", strong: true },
    ...(showCompanyColumn ? [{ text: "", align: "end" as const }] : []),
  ];

  const meta: PrintMetaField[] = [{ label: label("print.issuedOn"), value: printDate(new Date(), lang) }];
  if (selectedCount > 0 && selectionLabel) {
    meta.unshift({ label: label("print.period"), value: selectionLabel });
  }
  if (companies.length > 1) {
    meta.push({ label: label("print.companyLabel"), value: companies.map((c) => c.nameAr || c.name).join(" · ") });
  }
  meta.push({ label: label("print.sumCount"), value: printInteger(data.rows.length, lang) });

  const summary: PrintSummaryField[] = [
    { label: label("print.sumBilled"), value: printMoney(data.totalBilled, lang) },
    { label: label("print.sumCollected"), value: printMoney(data.totalPaid, lang) },
    { label: label("print.sumBalance"), value: printMoney(data.closingBalance, lang), emphasis: true },
  ];
  if (data.cardDifference !== 0) {
    summary.push({
      label: label("print.statementCardDifference").replace("{p1}", "").trim(),
      value: printMoney(Math.abs(data.cardDifference), lang),
    });
  }

  return renderPrintDocument({
    lang,
    company: issuer,
    title: label("print.customerStatementTitle"),
    subtitle: data.customerName,
    meta,
    summary,
    columns,
    rows,
    totals,
    emptyText: label("print.noMovements"),
    signatures: [labels.preparedBy, labels.reviewedBy, labels.approvedBy],
    footerNote: label("print.issuedFrom"),
  });
}

export default function CustomerStatementModal({ customerId, customerName, onClose }: Props) {
  const { t, locale, dir } = useI18n();
  const [data, setData] = useState<CustomerStatement | null>(null);
  /** Amounts follow the interface language, on screen and on the printed statement. */
  const money = (n: number) => formatNumberByLocale(n, locale, { maximumFractionDigits: 2 });
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [error, setError] = useState("");
  const { error: toastError } = useToast();
  // Empty = «كل الشركات». Otherwise the company ids (or __unassigned__) the
  // accountant narrowed the statement to.
  const [selected, setSelected] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const pickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const pickerMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const query = selected.length > 0 ? `?companies=${encodeURIComponent(selected.join(","))}` : "";
    fetch(`/api/customers/${encodeURIComponent(customerId)}/statement${query}`)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error || t("ui.couldNotLoadTheStatement"));
        return json as CustomerStatement;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        setStatus("loaded");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : t("ui.couldNotLoadTheStatement"));
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, selected, locale, t]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (pickerRef.current?.contains(target) || pickerMenuRef.current?.contains(target)) return;
      setPickerOpen(false);
    };
    // The menu is drawn in a portal, so it is not inside the button's own box:
    // Escape closes it and puts the focus back on the button it came from.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPickerOpen(false);
      pickerButtonRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  // Every company the customer has movements on. The API always returns the
  // whole account in `parts`, so the options stay put while a filter is applied.
  const companyOptions = useMemo(
    () => (data?.parts ?? []).filter((part) => part.kind === "COMPANY"),
    [data],
  );
  const hasUnassigned = useMemo(
    () => (data?.parts ?? []).some((part) => part.kind === "UNASSIGNED"),
    [data],
  );
  const companyParts = useMemo(
    () => (data?.parts ?? []).filter((part) => part.kind !== "OPENING"),
    [data],
  );

  const selectionLabel = () => {
    if (selected.length === 0) return t("ui.allCompanies");
    if (selected.length === 1) {
      const id = selected[0];
      if (id === UNASSIGNED_PART_KEY) return t("ui.noCompany");
      return companyOptions.find((part) => part.companyId === id)?.companyName ?? t("ui.oneCompany");
    }
    return t("ui.p1Companies", { p1: selected.length });
  };

  const toggleCompany = (id: string) => {
    setStatus("loading");
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  // The running balance inside each company, line by line, so a consolidated
  // statement answers "how much on this company" without mental arithmetic.
  const companyRunningById = useMemo(() => {
    const map = new Map<string, number>();
    const running = new Map<string, number>();
    for (const row of data?.rows ?? []) {
      const key = row.companyId ?? "";
      const next = (running.get(key) ?? 0) + (Number(row.debit) || 0) - (Number(row.credit) || 0);
      running.set(key, next);
      map.set(row.id, next);
    }
    return map;
  }, [data]);

  // Same rule as the printed sheet: a line names its company whenever the
  // customer runs on more than one.
  const showCompanyColumn = companyOptions.length > 1;
  const companyNameOf = (id: string | null | undefined) =>
    companyOptions.find((part) => part.companyId === id)?.companyName ?? t("ui.noCompany");

  const exportCsv = () => {
    if (!data) return;
    const rows = data.rows.map((r) => [
      dateText(r.date),
      TYPE_AR(t)[r.type] ?? r.type,
      r.ref ?? "",
      ...(showCompanyColumn ? [companyNameOf(r.companyId)] : []),
      r.description ?? "",
      String(r.debit),
      String(r.credit),
      String(r.balance),
    ]);
    exportRowsToXlsx(
      `statement-${customerName}-${new Date().toISOString().slice(0, 10)}`,
      [t("ui.date"), t("ui.type"), t("ui.number"), t("ui.description"), t("ui.debit"), t("ui.credit_3"), t("ui.balance")],
      rows,
      // The date column is a real date in the file, not a string that looks
      // like one, so Excel sorts and filters it as a date.
      { columnTypes: ["date", "text", "text", "text", "number", "number", "number"] },
    );
  };

  // The menu is drawn on the page body so the dialog's own clipped box cannot
  // cut it off, and pinned under the button that opened it.
  const pickerMenuStyle = (): React.CSSProperties => {
    const rect = pickerButtonRef.current?.getBoundingClientRect();
    const width = 240;
    if (!rect) return { position: "fixed", top: 8, left: 8, width, zIndex: SELECT_PANEL_Z };
    const preferred = dir === "rtl" ? rect.left : rect.right - width;
    const left = Math.min(Math.max(preferred, 8), Math.max(window.innerWidth - width - 8, 8));
    return {
      position: "fixed",
      top: Math.round(rect.bottom + 4),
      left: Math.round(left),
      width,
      zIndex: SELECT_PANEL_Z,
    };
  };


  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div dir={dir} className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 p-4">
          <h2 className="text-lg font-bold text-slate-900">{t("ui.statementP1_2", { p1: customerName })}</h2>
          <div className="flex items-center gap-2">
            <div className="relative" ref={pickerRef}>
              <button
                type="button"
                ref={pickerButtonRef}
                onClick={() => setPickerOpen((open) => !open)}
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                aria-label={t("ui.filterTheStatementByCompany")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {selectionLabel()}
                <ChevronDown size={14} />
              </button>
              {pickerOpen && createPortal(
                <div
                  ref={pickerMenuRef}
                  role="listbox"
                  style={pickerMenuStyle()}
                  className="w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setStatus("loading");
                      setSelected([]);
                      setPickerOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs ${
                      selected.length === 0 ? "bg-blue-50 font-semibold text-blue-700" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {t("ui.allCompanies")}
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  {companyOptions.map((part) => {
                    const id = part.companyId as string;
                    const checked = selected.includes(id);
                    return (
                      <label key={part.key} className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
                        <span className="flex items-center gap-2">
                          <input type="checkbox" checked={checked} onChange={() => toggleCompany(id)} />
                          {partLabel(part, t)}
                        </span>
                        <span className={part.closingBalance > 0 ? "text-red-600" : "text-slate-500"}>{money(part.closingBalance)}</span>
                      </label>
                    );
                  })}
                  {hasUnassigned && (
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selected.includes(UNASSIGNED_PART_KEY)}
                          onChange={() => toggleCompany(UNASSIGNED_PART_KEY)}
                        />
                        {t("ui.noCompany")}
                      </span>
                    </label>
                  )}
                  {companyOptions.length === 0 && !hasUnassigned && (
                    <p className="px-2 py-1.5 text-xs text-slate-500">{t("ui.thisCustomerHasNoCompanies")}</p>
                  )}
                </div>,
                document.body,
              )}
            </div>
            {/* A plain link to the server-rendered statement: the browser opens
                the page itself and the page prints itself, so nothing in the
                screen can leave a blank tab behind. */}
            <a
              href={`/print/statement/customer/${encodeURIComponent(customerId)}?lang=${locale === "en" ? "en" : "ar"}${selected.length > 0 ? `&companies=${encodeURIComponent(selected.join(","))}` : ""}`}
              target="_blank"
              rel="noopener"
              aria-disabled={!data}
              onClick={(e) => { if (!data) e.preventDefault(); }}
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 ${!data ? "pointer-events-none opacity-50" : ""}`}
            >
              <Printer size={14} /> {t("ui.print")}
            </a>
            <button onClick={exportCsv} disabled={!data} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <Download size={14} /> {t("ui.export")}
            </button>
            <button onClick={onClose} aria-label={t("ui.close")} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="max-h-[75vh] overflow-y-auto">
          {status === "loading" && <p className="p-10 text-center text-sm text-slate-500">{t("ui.loading")}</p>}
          {status === "error" && <p className="p-10 text-center text-sm text-red-600">{error}</p>}
          {status === "loaded" && data && (
            <>
              <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                <Stat label={t("ui.totalInvoices")} value={money(data.totalBilled)} tone="text-blue-700" />
                <Stat label={t("ui.paid_8")} value={money(data.totalPaid)} tone="text-green-700" />
                <Stat label={data.closingBalance < 0 ? t("ui.creditBalance") : t("ui.netTheDebt")} value={money(data.closingBalance < 0 ? data.creditBalance : data.closingBalance)} tone={data.closingBalance > 0 ? "text-red-600" : "text-green-700"} />
                {data.cardDifference !== 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {t("ui.aDifferenceBetweenTheStatement")} <span className="font-semibold">{money(Math.abs(data.cardDifference))}</span>
                    {data.cardDifference > 0
                      ? t("ui.theMovementsSayTheyOwe")
                      : t("ui.theCardSaysTheyOwe")}
                  </div>
                )}
                <Stat
                  label={t("ui.numberOfMovements")}
                  value={formatNumberByLocale(data.rows.length + (data.openingBalance !== 0 ? 1 : 0), locale, { maximumFractionDigits: 0 })}
                  tone="text-slate-700"
                />
              </div>
              {companyParts.length > 1 && (
                <div className="mx-4 mb-3 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                    <p className="text-xs font-semibold text-slate-600">{t("ui.balanceSplitAcrossCompanies")}</p>
                    <p className="text-xs text-slate-500">
                      {t("ui.totalP1_3", { p1: money(companyParts.reduce((sum, part) => sum + part.closingBalance, 0) + data.unallocatedOpening) })}
                    </p>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {companyParts.map((part) => {
                        const active = selected.length === 0 || selected.includes(part.companyId ?? UNASSIGNED_PART_KEY);
                        return (
                          <tr key={part.key} className={active ? "" : "opacity-40"}>
                            <td className="px-3 py-1.5 text-slate-700">{partLabel(part, t)}</td>
                            <td className="px-3 py-1.5 text-slate-500">{t("ui.p1Movements", { p1: part.rowCount })}</td>
                            <td className={`px-3 py-1.5 text-end font-semibold ${part.closingBalance > 0 ? "text-red-600" : "text-green-700"}`}>
                              {money(part.closingBalance)}
                            </td>
                          </tr>
                        );
                      })}
                      {data.unallocatedOpening !== 0 && (
                        <tr>
                          <td className="px-3 py-1.5 text-slate-700">{t("ui.unallocatedOpeningBalance")}</td>
                          <td className="px-3 py-1.5 text-slate-500">—</td>
                          <td className="px-3 py-1.5 text-end font-semibold text-slate-700">{money(data.unallocatedOpening)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
              {selected.length > 0 && data.unallocatedOpening !== 0 && (
                <p className="mx-4 mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {t("ui.thereIsAnOpeningBalance", { p1: money(data.unallocatedOpening) })}
                </p>
              )}
              {data.rows.length === 0 && data.openingBalance === 0 ? (
                <p className="border-t border-slate-200 p-10 text-center text-sm text-slate-500">{t("ui.thisCustomerSAccountHas")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        {[t("ui.date"), t("ui.type"), t("ui.number"), ...(showCompanyColumn ? [t("ui.company")] : []), t("ui.description"), t("ui.debit"), t("ui.credit_3"), t("ui.balance"), ...(showCompanyColumn ? [t("ui.balanceWithinCompany")] : [])].map((h) => (
                          <th key={h} className="px-3 py-2 text-start text-xs font-medium text-gray-500">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {/* A balance with no movement behind it needs its own line:
                          «0 حركة» next to «مديونية 8,500» is a statement nobody
                          can tie out. */}
                      {data.openingBalance !== 0 && (
                        <tr className="bg-amber-50/60">
                          <td className="px-3 py-2 whitespace-nowrap text-slate-500">—</td>
                          <td className="px-3 py-2 font-medium text-amber-900">{t("print.openingBalance")}</td>
                          <td className="px-3 py-2" dir="ltr">—</td>
                          {showCompanyColumn && <td className="px-3 py-2 text-xs text-gray-600">—</td>}
                          <td className="px-3 py-2 text-xs text-amber-900">{t("ui.balanceBeforeThisStatement")}</td>
                          <td className="px-3 py-2 text-blue-700">{data.openingBalance > 0 ? money(data.openingBalance) : "—"}</td>
                          <td className="px-3 py-2 text-green-700">{data.openingBalance < 0 ? money(Math.abs(data.openingBalance)) : "—"}</td>
                          <td className="px-3 py-2 font-semibold">{money(data.openingBalance)}</td>
                          {showCompanyColumn && <td className="px-3 py-2 text-gray-500">—</td>}
                        </tr>
                      )}
                      {data.rows.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 whitespace-nowrap">{dateText(r.date)}</td>
                          <td className="px-3 py-2">{TYPE_AR(t)[r.type] ?? r.type}</td>
                          <td className="px-3 py-2" dir="ltr">{r.ref ?? "—"}</td>
                          {showCompanyColumn && <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-600">{companyNameOf(r.companyId)}</td>}
                          <td className="px-3 py-2 text-xs text-gray-600">{r.description ?? ""}</td>
                          <td className="px-3 py-2 text-blue-700">{r.debit > 0 ? money(r.debit) : "—"}</td>
                          <td className="px-3 py-2 text-green-700">{r.credit > 0 ? money(r.credit) : "—"}</td>
                          <td className="px-3 py-2 font-semibold">{money(r.balance)}</td>
                          {showCompanyColumn && <td className="px-3 py-2 tabular-nums text-gray-700">{money(companyRunningById.get(r.id) ?? 0)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-lg font-bold ${tone}`}>{value}</p>
    </div>
  );
}
