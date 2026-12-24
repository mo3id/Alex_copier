"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { useI18n, type TFn } from "@/i18n/context";
import { useConfirm, useToast } from "@/components/UIProvider";
import { apiErrorMessage } from "@/lib/api-client";
import { getErrorDefinition } from "@/lib/error-catalog";
import RefreshButton from "@/components/RefreshButton";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { usePermissions } from "@/components/PermissionsProvider";
import { requiredPageForPath } from "@/lib/route-access";
import { DateTimeCell } from "@/components/DateTimeCell";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import Pagination from "@/components/Pagination";
import { formatEgyptDateISO } from "@/lib/datetime";
import { formatNumberByLocale } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

const PAGE_LABELS_AR: Record<string, string> = {
  dashboard: "لوحة التحكم",
  sales: "المبيعات",
  purchases: "المشتريات",
  suppliers: "الموردون",
  customers: "العملاء",
  contracts: "العقود",
  machines: "الماكينات",
  products: "المنتجات",
  inventory: "المخزون",
  warehouses: "المستودعات",
  treasury: "الخزينة",
  finance: "المصروفات",
  returns: "المرتجعات",
  settlements: "التسويات",
  investors: "المستثمرون",
  serviceRequests: "طلبات الصيانة",
  engineers: "المهندسون",
  reports: "التقارير",
  companies: "الشركات",
  settings: "المستخدمون والإعدادات",
  ADMIN: "إدارة الأدوار والبلاغات",
};

function errorCodeLabel(code: string, locale: string): string {
  const def = getErrorDefinition(code);
  if (def && code !== "INTERNAL_ERROR") return locale === "ar" ? def.ar : def.en;
  if (code === "INTERNAL_ERROR") return locale === "ar" ? "خطأ داخلي في الخادم" : "Internal server error";
  return code;
}

function errorPathLabel(path: string | null | undefined, locale: string): string {
  if (!path) return "—";
  if (locale !== "ar") return path;
  const page = requiredPageForPath(path);
  return (page && PAGE_LABELS_AR[page]) || path;
}

interface ErrorReport {
  id: string;
  code: string;
  status: string;
  kind?: string | null;
  messageAr: string;
  messageEn: string;
  hintAr?: string | null;
  requestId?: string | null;
  path?: string | null;
  action?: string | null;
  userPhone?: string | null;
  details?: string | null;
  hintEn?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export default function ErrorReportsPage() {
  const { t, locale } = useI18n();
  const { success, error: toastError } = useToast();
  const confirmAction = useConfirm();
  const { canAct } = usePermissions();
  const canEditReports = canAct("settings", "edit");
  const [reports, setReports] = useState<ErrorReport[]>([]);
  // Both filters open on «الكل»: an inbox that hides reports by default is an
  // inbox nobody trusts. Narrowing it is the reader's choice, one click away.
  const [filter, setFilter] = useState("ALL");
  const [kindFilter, setKindFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  // One report opens at a time, in place: the payload and the request id are the
  // only things that let someone act on a report, and they were never shown.
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/error-reports?status=${filter}&kind=${kindFilter}&page=${page}&pageSize=${pageSize}`);
      const data = await res.json();
      if (res.status === 403) {
        setReports([]);
        return;
      }
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      setReports(Array.isArray(data?.reports) ? data.reports : []);
      setTotal(Number(data?.total ?? 0));
    } catch {
      toastError(t("common.connectionError"));
    } finally {
      setLoading(false);
    }
  }, [filter, kindFilter, page, pageSize, t, toastError]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const setStatus = async (id: string, status: "NEW" | "RESOLVED") => {
    const res = await fetch(`/api/error-reports/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
      return;
    }
    success(t("common.savedSuccessfully"));
    load();
  };

  return (
    <div className="space-y-5">
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border ${SECTION_THEME.discrepancies.border} ${SECTION_THEME.discrepancies.surface} p-5 shadow-sm`}>
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />{t("common.errorInbox.Title")}</h1>
          <p className="mt-1 text-sm text-slate-500">{t("common.errorInbox.Subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={kindFilter}
            onChange={(e) => { setKindFilter(e.target.value); setPage(1); }}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-44"
            aria-label={t("common.errorInbox.KindFilter")}
          >
            <option value="FAULT">{t("common.errorInbox.KindFault")}</option>
            <option value="REFUSAL">{t("common.errorInbox.KindRefusal")}</option>
            <option value="USER">{t("common.errorInbox.KindUser")}</option>
            <option value="ALL">{t("common.errorInbox.KindAll")}</option>
          </select>
          <select
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setPage(1); }}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-44"
            aria-label={t("common.errorInbox.Filter")}
          >
            <option value="NEW">{t("common.errorInbox.New")}</option>
            <option value="RESOLVED">{t("common.errorInbox.Resolved")}</option>
            <option value="ALL">{t("common.all")}</option>
          </select>
          <button
            type="button"
            disabled={reports.length === 0}
            onClick={() => {
              // A browser pop-up was the only guard, and a click that swept the
              // whole inbox needs a dialog that says how many reports it takes
              // and cannot be dismissed by reflex.
              void (async () => {
                const confirmed = await confirmAction({
                  title: t("common.errorInbox.Clear"),
                  message: `${t("common.errorInbox.ClearConfirm")} (${formatNumberByLocale(total, locale)})`,
                  confirmLabel: t("common.errorInbox.Clear"),
                });
                if (!confirmed) return;
                const res = await fetch(`/api/error-reports?status=${filter}&kind=${kindFilter}`, { method: "DELETE" });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                  toastError(apiErrorMessage(data, t));
                  return;
                }
                success(`${t("common.errorInbox.Cleared")} (${data.deleted ?? 0})`);
                load();
              })();
            }}
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
          >
            {t("common.errorInbox.Clear")}
          </button>
          <TablePrintButton page="settings" title={"تقارير الأخطاء"} filename="error-reports" getRows={async () => {
              // Every filtered report, not just the page on screen.
              const collected: ErrorReport[] = [];
              for (let p = 1; ; p += 1) {
                const res = await fetch(`/api/error-reports?status=${filter}&kind=${kindFilter}&page=${p}&pageSize=200`);
                if (!res.ok) break;
                const body = await res.json().catch(() => null);
                const rows = Array.isArray(body?.reports) ? (body.reports as ErrorReport[]) : [];
                collected.push(...rows);
                const count = Number(body?.total ?? collected.length);
                if (rows.length === 0 || collected.length >= count) break;
              }
              return {
                headers: [
                  t("common.errorInbox.Code"),
                  t("common.errorInbox.Message"),
                  t("common.page"),
                  t("common.time"),
                  t("common.status"),
                ],
                rows: collected.map((report) => [
                  errorCodeLabel(report.code, locale),
                  locale === "en" ? report.messageEn || report.messageAr : report.messageAr,
                  report.path || "",
                  formatEgyptDateISO(report.createdAt),
                  report.status === "RESOLVED" ? t("common.errorInbox.Resolved") : t("common.errorInbox.New"),
                ]),
              };
            }} />
          <ExportButton
            filename="error-reports"
            disabled={reports.length === 0}
            getExport={async () => {
              // Every filtered report, not just the page on screen.
              const collected: ErrorReport[] = [];
              for (let p = 1; ; p += 1) {
                const res = await fetch(`/api/error-reports?status=${filter}&kind=${kindFilter}&page=${p}&pageSize=200`);
                if (!res.ok) break;
                const body = await res.json().catch(() => null);
                const rows = Array.isArray(body?.reports) ? (body.reports as ErrorReport[]) : [];
                collected.push(...rows);
                const count = Number(body?.total ?? collected.length);
                if (rows.length === 0 || collected.length >= count) break;
              }
              return {
                headers: [
                  t("common.errorInbox.Code"),
                  t("common.errorInbox.Message"),
                  t("common.page"),
                  t("common.time"),
                  t("common.status"),
                ],
                rows: collected.map((report) => [
                  errorCodeLabel(report.code, locale),
                  locale === "en" ? report.messageEn || report.messageAr : report.messageAr,
                  report.path || "",
                  formatEgyptDateISO(report.createdAt),
                  report.status === "RESOLVED" ? t("common.errorInbox.Resolved") : t("common.errorInbox.New"),
                ]),
              };
            }}
          />
          <RefreshButton onRefresh={load} refreshing={loading} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="p-3 text-start font-semibold">{t("common.errorInbox.Code")}</th>
              <th className="p-3 text-start font-semibold">{t("common.errorInbox.Message")}</th>
              <th className="p-3 text-start font-semibold">{t("common.page")}</th>
              <th className="p-3 text-start font-semibold">{t("common.time")}</th>
              <th className="p-3 text-start font-semibold">{t("common.actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {reports.map((report) => (
              <Fragment key={report.id}>
              <tr
                className="cursor-pointer align-top hover:bg-slate-50/60"
                onClick={() => setOpenId((current) => (current === report.id ? null : report.id))}
              >
                <td className="p-3 text-xs font-medium text-slate-700" title={report.code}>
                  {/* The code is what tells one failure from another — DASHBOARD_DIAG
                      and P2028 are different problems. The label alone printed the
                      same sentence on every row, so the code leads and the label
                      explains it underneath. */}
                  <span dir="ltr" className="font-mono text-[11px] text-slate-600">{report.code}</span>
                  <span
                    className={`ms-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      report.kind === "REFUSAL"
                        ? "bg-amber-100 text-amber-800"
                        : report.kind === "USER"
                          ? "bg-sky-100 text-sky-800"
                          : "bg-rose-100 text-rose-800"
                    }`}
                  >
                    {report.kind === "REFUSAL"
                      ? t("common.errorInbox.KindRefusal")
                      : report.kind === "USER"
                        ? t("common.errorInbox.KindUser")
                        : t("common.errorInbox.KindFault")}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-normal text-slate-500">{errorCodeLabel(report.code, locale)}</span>
                </td>
                <td className="p-3">
                  {/* The stored message is what was actually sent. The catalogue
                      label is a nicer wording of the same thing, so it is used
                      only when it exists for this exact code — an unknown code
                      used to fall back to the generic «حدث خطأ غير متوقع» and
                      hide the message the reporter wrote. */}
                  <p dir="rtl" className="font-medium text-slate-900">{report.messageAr}</p>

                  {report.requestId && <p dir="ltr" className="mt-1 text-start font-mono text-[11px] text-slate-400">#{report.requestId}</p>}
                </td>
                <td className="p-3 text-xs text-slate-600" title={report.path || undefined}>
                  {errorPathLabel(report.path, locale)}
                </td>
                <td className="p-3 text-xs text-slate-600"><DateTimeCell value={report.createdAt} /></td>
                <td className="p-3">
                  {canEditReports ? (
                    report.status === "NEW" ? (
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); void setStatus(report.id, "RESOLVED"); }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 size={14} /> {t("common.errorInbox.Resolve")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); void setStatus(report.id, "NEW"); }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <RotateCcw size={14} /> {t("common.errorInbox.Reopen")}
                      </button>
                    )
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </td>
              </tr>
              {openId === report.id && (
                <tr className="bg-slate-50">
                  <td colSpan={5} className="p-3">
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1 text-xs text-slate-700">
                        <div><span className="font-semibold">{t("ui.code_2")} </span><bdi dir="ltr" className="font-mono">{report.code}</bdi></div>
                        <div><span className="font-semibold">{t("ui.message")} </span>{report.messageAr}</div>
                        {report.hintAr && <div><span className="font-semibold">{t("ui.whatToDo")} </span>{report.hintAr}</div>}
                        <div><span className="font-semibold">{t("ui.page")} </span><bdi dir="ltr">{report.path || "—"}</bdi></div>
                        {report.action && <div><span className="font-semibold">{t("ui.action")} </span>{report.action}</div>}
                        <div><span className="font-semibold">{t("ui.requestNumber")} </span><bdi dir="ltr" className="font-mono">{report.requestId || "—"}</bdi></div>
                        <div><span className="font-semibold">{t("ui.reportTime")} </span><DateTimeCell value={report.createdAt} /></div>
                        {report.resolvedAt && <div><span className="font-semibold">{t("ui.resolved")} </span><DateTimeCell value={report.resolvedAt} /></div>}
                        {canEditReports && (
                          <div className="pt-2">
                            {report.status === "NEW" ? (
                              <button
                                type="button"
                                onClick={() => void setStatus(report.id, "RESOLVED")}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 size={14} /> {t("common.errorInbox.Resolve")}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void setStatus(report.id, "NEW")}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white"
                              >
                                <RotateCcw size={14} /> {t("common.errorInbox.Reopen")}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="mb-1 text-xs font-semibold text-slate-700">{t("ui.theErrorDetailsAsThey")}</div>
                        <pre dir="ltr" className="max-h-64 overflow-auto rounded-xl bg-white p-2 text-left text-[11px] leading-relaxed">
                          {report.details ? report.details : t("ui.noDetailsWereSavedFor")}
                        </pre>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {!loading && reports.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-400">{t("common.errorInbox.NoReports")}</p>
        )}
      </div>

      {!loading && (
        <div>
          <p className="mb-1 text-xs text-slate-500">
            {t("common.resultsCount")}: {total.toLocaleString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB")}
          </p>
          <Pagination
            currentPage={page}
            totalPages={Math.max(1, Math.ceil(total / pageSize))}
            onPageChange={setPage}
            totalItems={total}
            pageSize={pageSize}
            showSummaryWhenSinglePage
          />
        </div>
      )}
    </div>
  );
}


