"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import SortableTh from "@/components/SortableTh";
import Link from "next/link";
import { History, Search } from "lucide-react";
import { actionLabel, entityLabel, roleLabel, screenLabel } from "@/lib/audit-readability";
import Pagination from "@/components/Pagination";
import { useI18n } from "@/i18n/context";
import { formatNumberByLocale } from "@/lib/format-number";
import ExportButton from "@/components/ExportButton";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { Printer } from "lucide-react";
import { SectionIcon } from "@/components/design/PageSurface";
import DateField from "@/components/DateField";

interface AuditRow {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  recordRef?: string | null;
  companyId: string | null;
  entity: string;
  entityId: string | null;
  action: string;
  screen: string | null;
  // The API no longer sends the raw snapshots: it sends the sentence list.
  changes?: Array<{ field: string; label: string; from: string; to: string }>;
  changedFields: string[] | null;
  createdAt: string;
}

interface AuditResponse {
  total: number;
  rows: AuditRow[];
  entities: Array<{ entity: string; count: number }>;
  actors: Array<{ id: string | null; name: string | null; count: number }>;
}

/** Where each entity's record lives, so a row opens the thing it describes. */
const ENTITY_ROUTES: Record<string, (id: string) => string> = {
  SalesOrder: (id) => `/sales/${id}`,
  PurchaseOrder: (id) => `/purchases/${id}`,
  Customer: (id) => `/customers/${id}`,
  Supplier: (id) => `/suppliers/${id}`,
  Product: (id) => `/products/${id}`,
  Machine: (id) => `/machines/${id}`,
  Contract: (id) => `/contracts/${id}`,
  Expense: (id) => `/expenses/${id}`,
  Treasury: (id) => `/treasury/${id}`,
  TreasuryTransaction: () => `/treasury`,
  JournalEntry: () => `/reports`,
  ReturnTransaction: (id) => `/returns/${id}`,
  Settlement: (id) => `/settlements/${id}`,
  User: () => `/users`,
  Company: () => `/companies`,
};

const ACTION_LABEL: Record<string, { ar: string; en: string }> = {
  CREATE: { ar: "إضافة", en: "Created" },
  UPDATE: { ar: "تعديل", en: "Updated" },
  DELETE: { ar: "حذف", en: "Deleted" },
};

/**
 * سجل التغييرات — every create, update and delete in the system, who did it and
 * when. Read-only: nothing here edits or removes a row.
 */
export default function AuditLogPage() {
  const { t, locale } = useI18n();
  const isArabic = locale === "ar";

  const [data, setData] = useState<AuditResponse>({ total: 0, rows: [], entities: [], actors: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [actorId, setActorId] = useState("");
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [screen, setScreen] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  // The order the whole log is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "createdAt", dir: "desc" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (actorId) params.set("actorId", actorId);
      if (entity) params.set("entity", entity);
      if (action) params.set("action", action);
      if (screen) params.set("screen", screen);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (search) params.set("q", search);
      params.set("sort", sort.field);
      params.set("dir", sort.dir);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      const res = await fetch(`/api/audit-log?${params.toString()}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error || t("auditLog.loadFailed"));
        return;
      }
      setData({
        total: Number(body?.total ?? 0),
        rows: Array.isArray(body?.rows) ? body.rows : [],
        entities: Array.isArray(body?.entities) ? body.entities : [],
        actors: Array.isArray(body?.actors) ? body.actors : [],
      });
    } catch {
      setError(t("auditLog.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [actorId, entity, action, screen, from, to, search, page, pageSize, sort.field, sort.dir, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const when = useMemo(
    () =>
      (value: string) =>
        new Date(value).toLocaleString(isArabic ? "ar-EG-u-nu-latn" : "en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        }),
    [isArabic],
  );

  // The log is the one table an auditor asks to take away: it had no print and
  // no export, so the only way out of it was a screenshot. Both walk every
  // matching row with the filters that are on screen, not just the page shown.
  const fetchAllRows = async (): Promise<AuditRow[]> => {
    const params = new URLSearchParams();
    if (actorId) params.set("actorId", actorId);
    if (entity) params.set("entity", entity);
    if (action) params.set("action", action);
    if (screen) params.set("screen", screen);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (search) params.set("q", search);
    params.set("page", "1");
    params.set("pageSize", "5000");
    const res = await fetch(`/api/audit-log?${params.toString()}`, { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    return Array.isArray(body?.rows) ? (body.rows as AuditRow[]) : [];
  };

  // A row can carry a note instead of a person (a manual repair, a scheduled
  // job). Printed bare it read as a user name, so a note is labelled as the
  // system and only a real account is shown as one.
  const actorText = (row: AuditRow) => {
    if (row.actorId) return row.actorName || row.actorId;
    if (row.actorName) return `${t("auditLog.system")} · ${row.actorName}`;
    return row.actorRole ? t("auditLog.deletedUser") : t("auditLog.system");
  };

  const logTable = (rows: AuditRow[]) => ({
    headers: [
      t("auditLog.when"),
      t("auditLog.user"),
      t("auditLog.action"),
      t("auditLog.entity"),
      t("auditLog.screen"),
      t("auditLog.changed"),
    ],
    rows: rows.map((row) => [
      when(row.createdAt),
      actorText(row),
      actionLabel(row.action, locale),
      entityLabel(row.entity, locale),
      row.screen ? screenLabel(row.screen, locale) : "—",
      // The printed and exported log says the same thing as the screen: the
      // fields that actually moved, with their old and new values. It used to
      // print the raw stored field list, which carried createdAt/updatedAt and
      // a balance that had not changed.
      Array.isArray(row.changes) && row.changes.length
        ? row.changes
            .map((change) =>
              row.action === "CREATE"
                ? `${change.label}: ${change.to}`
                : row.action === "DELETE"
                  ? `${change.label}: ${change.from}`
                  : `${change.label}: من ${change.from} إلى ${change.to}`,
            )
            .join("؛ ")
        : (row.changedFields ?? []).join("، "),
    ]),
  });

  const printLog = async () => {
    const rows = await fetchAllRows();
    const table = logTable(rows);
    await printHtmlDocument(
      buildPrintTable(t("auditLog.title"), table.headers, table.rows, locale, [
        { label: t("ui.rowsPrinted"), value: String(rows.length) },
      ]),
      t("auditLog.title"),
    );
  };

  const exportLog = async () => logTable(await fetchAllRows());

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />{t("auditLog.title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("auditLog.subtitle")}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.user")}</span>
          <select value={actorId} onChange={(event) => { setActorId(event.target.value); setPage(1); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">{t("auditLog.allUsers")}</option>
            {data.actors.map((actor) => (
              <option key={actor.id} value={actor.id ?? ""}>
                {actor.name || actor.id}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.entity")}</span>
          <select value={entity} onChange={(event) => { setEntity(event.target.value); setPage(1); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">{t("auditLog.allEntities")}</option>
            {data.entities.map((row) => (
              <option key={row.entity} value={row.entity}>
                {entityLabel(row.entity, locale)} ({formatNumberByLocale(row.count, locale)})
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.action")}</span>
          <select value={action} onChange={(event) => { setAction(event.target.value); setPage(1); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">{t("auditLog.allActions")}</option>
            <option value="CREATE">{t("auditLog.create")}</option>
            <option value="UPDATE">{t("auditLog.update")}</option>
            <option value="DELETE">{t("auditLog.delete")}</option>
            <option value="RESTORE">{actionLabel("RESTORE", locale)}</option>
            <option value="PASSWORD_REVEAL">{actionLabel("PASSWORD_REVEAL", locale)}</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.screen")}</span>
          <input value={screen} onChange={(event) => { setScreen(event.target.value); setPage(1); }} placeholder="/sales" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.from")}</span>
          <DateField value={from} onChange={(iso) => { setFrom(iso); setPage(1); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          {/* The browser prints its own date order here (12/24/2026) while the
              table below prints 24/12/2026 for the same day. The chosen day is
              echoed in the table's format so the two never disagree. */}
          {from && <span className="mt-1 block text-[11px] text-slate-500">{when(from)}</span>}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.to")}</span>
          <DateField value={to} onChange={(iso) => { setTo(iso); setPage(1); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          {to && <span className="mt-1 block text-[11px] text-slate-500">{when(to)}</span>}
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-medium text-slate-600">{t("auditLog.search")}</span>
          <div className="flex items-center gap-2 rounded-xl border border-slate-300 px-3 py-2">
            <Search size={15} className="text-slate-400" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className="w-full text-sm outline-none" />
          </div>
          {/* A filtered list has to say how much it found, or the reader cannot
              tell an empty filter from a list that ends on this page. */}
          <span className="mt-1 block text-[11px] text-slate-500">{t("ui.p1Results", { p1: data.total })}</span>
        </label>
      </div>

      {error && <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div>}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-700">
          <History size={16} />
          {t("auditLog.total")}: {formatNumberByLocale(data.total, locale)}
          <div className="ms-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => void printLog()}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100"
            >
              <Printer size={15} /> {t("common.print")}
            </button>
            <ExportButton filename="audit-log" getExport={exportLog} />
          </div>
        </div>
        {!loading && data.rows.length > 0 && (
          <p className="mb-2 text-xs text-slate-500">{t("auditLog.openHint")}</p>
        )}
        {loading ? (
          <div className="py-6 text-center text-sm text-slate-500">{t("common.loading")}</div>
        ) : data.rows.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">{t("auditLog.empty")}</div>
        ) : (
          <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <SortableTh label={t("auditLog.when")} field="createdAt" current={sort} dateFields={["createdAt"]} className="py-2 text-start font-medium" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "createdAt", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("auditLog.user")} field="actorName" current={sort} className="py-2 text-start font-medium" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "actorName", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("auditLog.action")} field="action" current={sort} className="py-2 text-start font-medium" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "action", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("auditLog.entity")} field="entity" current={sort} className="py-2 text-start font-medium" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "entity", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("auditLog.screen")} field="screen" current={sort} className="py-2 text-start font-medium" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "screen", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="py-2 text-start font-medium">{t("auditLog.changed")}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const route = row.entityId ? ENTITY_ROUTES[row.entity]?.(row.entityId) : undefined;
                  return (
                    <Fragment key={row.id}>
                      <tr
                        className="cursor-pointer border-b border-slate-100 hover:bg-slate-50"
                        onClick={() => setOpenRow(openRow === row.id ? null : row.id)}
                      >
                        <td className="py-2 text-xs text-slate-600">{when(row.createdAt)}</td>
                        <td className="py-2 text-xs">
                          <div>
                            {actorText(row)}
                          </div>
                          {row.actorRole && (
                            <div className="text-[11px] text-slate-500">{roleLabel(row.actorRole, locale)}</div>
                          )}
                        </td>
                        <td className="py-2 text-xs">
                          <span
                            className={
                              row.action === "DELETE"
                                ? "rounded-full bg-rose-50 px-2 py-0.5 text-rose-700"
                                : row.action === "CREATE"
                                  ? "rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700"
                                  : "rounded-full bg-amber-50 px-2 py-0.5 text-amber-700"
                            }
                          >
                            {actionLabel(row.action, locale)}
                          </span>
                        </td>
                        <td className="py-2 text-xs">
                          {route ? (
                            <Link href={route} className="text-sky-700 hover:underline" onClick={(event) => event.stopPropagation()}>
                              {entityLabel(row.entity, locale)}
                            </Link>
                          ) : (
                            entityLabel(row.entity, locale)
                          )}
                          {row.recordRef && (
                            <div className="text-[11px] text-slate-500">{row.recordRef}</div>
                          )}
                        </td>
                        <td className="py-2 text-xs text-slate-600">
                          {screenLabel(row.screen, locale)}
                        </td>
                        <td className="py-2 text-xs text-slate-600">
                          {Array.isArray(row.changes) && row.changes.length
                            ? row.changes.slice(0, 5).map((change) => change.label).join("، ")
                            : "—"}
                        </td>
                      </tr>
                      {openRow === row.id && (
                        <tr className="border-b border-slate-100 bg-slate-50">
                          <td colSpan={6} className="p-3">
                            <div className="space-y-1.5 rounded-xl bg-white p-3">
                              <div className="mb-2 border-b border-slate-100 pb-2 text-xs font-semibold text-slate-700">
                                {`${actorText(row)}`}
                                {row.actorRole ? ` (${roleLabel(row.actorRole, locale)})` : ""}
                                {` — ${actionLabel(row.action, locale)} — ${entityLabel(row.entity, locale)}`}
                                {row.recordRef ? ` ${row.recordRef}` : ""}
                                {row.screen ? ` — ${screenLabel(row.screen, locale)}` : ""}
                                {` — ${when(row.createdAt)}`}
                              </div>
                              {Array.isArray(row.changes) && row.changes.length ? (
                                row.changes.map((change) => (
                                  <div key={change.field} className="text-xs leading-6 text-slate-700">
                                    <span className="font-semibold">{change.label}</span>
                                    {": "}
                                    {row.action === "CREATE" ? (
                                      <span>{change.to}</span>
                                    ) : row.action === "DELETE" ? (
                                      <span>{change.from}</span>
                                    ) : (
                                      <span>
                                        من <span className="font-medium">{change.from}</span> إلى{" "}
                                        <span className="font-medium">{change.to}</span>
                                      </span>
                                    )}
                                  </div>
                                ))
                              ) : (
                                <div className="text-xs text-slate-500">{t("auditLog.empty")}</div>
                              )}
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

          {/* On a phone the table is too wide to read: one card per change. */}
          <div className="space-y-2 md:hidden">
            {data.rows.map((row) => {
              const route = row.entityId ? ENTITY_ROUTES[row.entity]?.(row.entityId) : undefined;
              return (
                <div key={row.id} className="rounded-xl border border-slate-200 p-3">
                  <button
                    type="button"
                    onClick={() => setOpenRow(openRow === row.id ? null : row.id)}
                    className="w-full text-start"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">{when(row.createdAt)}</span>
                      <span
                        className={
                          row.action === "DELETE"
                            ? "rounded-full bg-rose-50 px-2 py-0.5 text-[11px] text-rose-700"
                            : row.action === "CREATE"
                              ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700"
                              : "rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700"
                        }
                      >
                        {actionLabel(row.action, locale)}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-slate-800">
                      {route ? (
                        <Link href={route} className="text-sky-700 hover:underline" onClick={(event) => event.stopPropagation()}>
                          {entityLabel(row.entity, locale)}
                        </Link>
                      ) : (
                        entityLabel(row.entity, locale)
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">{actorText(row)}</div>
                    {row.screen && (
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {screenLabel(row.screen, locale)}
                      </div>
                    )}
                  </button>
                  {openRow === row.id && (
                    <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2">
                      {Array.isArray(row.changes) && row.changes.length ? (
                        row.changes.map((change) => (
                          <div key={change.field} className="text-[11px] leading-6 text-slate-700">
                            <span className="font-semibold">{change.label}</span>
                            {": "}
                            {row.action === "CREATE" ? (
                              <span>{change.to}</span>
                            ) : row.action === "DELETE" ? (
                              <span>{change.from}</span>
                            ) : (
                              <span>
                                من <span className="font-medium">{change.from}</span> إلى{" "}
                                <span className="font-medium">{change.to}</span>
                              </span>
                            )}
                          </div>
                        ))
                      ) : (
                        <div className="text-[11px] text-slate-500">{t("auditLog.empty")}</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalPages={Math.max(1, Math.ceil(data.total / pageSize))}
        onPageChange={setPage}
        totalItems={data.total}
        pageSize={pageSize}
        showSummaryWhenSinglePage
      />
      <div className="flex items-center justify-end gap-2 text-xs text-slate-500">
        <span>{t("auditLog.pageSize")}</span>
        <select
          value={pageSize}
          onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}
          className="w-20 rounded-lg border border-slate-300 px-2 py-1"
        >
          {[25, 50, 100].map((size) => (
            <option key={size} value={size}>{size}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
