"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Printer, Save, Undo2 } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { ACTION_LABELS, type ActionKey } from "@/lib/rbac-catalog";
import { useI18n } from "@/i18n/context";
import { useConfirm, useToast } from "@/components/UIProvider";
import RolesList, { type RoleRow } from "@/components/roles/RolesList";
import PermissionsMatrix, {
  emptyMatrix,
  type MatrixPage,
  type MatrixState,
} from "@/components/roles/PermissionsMatrix";
import { apiErrorMessage } from "@/lib/api-client";
import { isIrreducibleRole, roleLabel } from "@/lib/permissions";
import PrinterLoader from "@/components/PrinterLoader";
import CompanyAccessSection from "@/components/roles/CompanyAccessSection";
import FormModal from "@/components/FormModal";
import { SectionIcon } from "@/components/design/PageSurface";

interface Diff {
  pagesOn: number;
  pagesOff: number;
  actionsOn: number;
  actionsOff: number;
}

/**
 * The general manager is the only role the API protects, so it is also the one
 * worth landing on last: opening the screen should show an editable matrix, not
 * a screen of switches that refuse to move.
 */
function preferredRole(roles: RoleRow[]): string | null {
  return roles.find((r) => !r.protected)?.id ?? roles[0]?.id ?? null;
}

export default function RolesPermissionsPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const confirmAction = useConfirm();

  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pages, setPages] = useState<MatrixPage[]>([]);
  const [roleMeta, setRoleMeta] = useState<{
    key: string;
    name: string;
    isSystem: boolean;
    protected: boolean;
  } | null>(null);

  /** The saved state, so a diff can be computed and Discard can restore it. */
  const [saved, setSaved] = useState<MatrixState>({ pages: {}, actions: {} });
  const [draft, setDraft] = useState<MatrixState>({ pages: {}, actions: {} });
  const [loading, setLoading] = useState(true);
  /** Which role's matrix is on screen, so the swap shows a loader. */
  const [matrixFor, setMatrixFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // A custom role had no way to be created from the screen: the API accepted one
  // and it worked, but the list only ever showed the nine built-ins.
  const [showCreate, setShowCreate] = useState(false);
  const [newRole, setNewRole] = useState({ name: "", key: "", description: "", copyFromKey: "" });
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  // Renaming and deleting a custom role. The API already refuses both for the
  // built-in nine and refuses deleting a role someone still holds, naming the
  // count; the screen simply never offered either.
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState({ name: "", description: "" });
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");

  const applyRoles = useCallback((data: RoleRow[]) => {
    setRoles(data);
    setSelectedId((current) =>
      current && data.some((r) => r.id === current) ? current : preferredRole(data)
    );
    setLoading(false);
  }, []);

  const loadRoles = useCallback(async () => {
    try {
      const res = await fetch("/api/roles", { cache: "no-store" });
      if (!res.ok) {
        setLoadError(true);
        return;
      }
      applyRoles((await res.json()) as RoleRow[]);
    } catch {
      setLoadError(true);
    }
  }, [applyRoles]);

  useEffect(() => {
    let cancelled = false;
    // The setState calls live in the continuation, not the effect body.
    fetch("/api/roles", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("forbidden");
        return (await res.json()) as RoleRow[];
      })
      .then((data) => {
        if (!cancelled) applyRoles(data);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyRoles]);

  // Load the matrix whenever the selected role changes.
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;

    fetch(`/api/roles/${selectedId}/permissions`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("failed");
        return (await res.json()) as {
          role: { key: string; name: string; isSystem: boolean; protected?: boolean };
          pages: MatrixPage[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        const initial = emptyMatrix(data.pages);
        setPages(data.pages);
        setRoleMeta({
          key: data.role.key,
          name: data.role.name,
          isSystem: data.role.isSystem,
          // The server decides; isSystem alone is only a column that can lag.
          protected: data.role.protected ?? data.role.isSystem,
        });
        setSaved(initial);
        setDraft(initial);
        setMatrixFor(selectedId);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  // Derived, not set inside the effect: a role swap shows the loader until the
  // matrix on screen belongs to the role now selected.
  const matrixLoading = Boolean(selectedId) && matrixFor !== selectedId;

  const diff = useMemo<Diff>(() => {
    let pagesOn = 0;
    let pagesOff = 0;
    let actionsOn = 0;
    let actionsOff = 0;

    for (const page of pages) {
      if ((saved.pages[page.key] ?? false) !== (draft.pages[page.key] ?? false)) {
        if (draft.pages[page.key]) pagesOn++;
        else pagesOff++;
      }
      for (const action of page.actions) {
        const ref = `${page.key}:${action.key}`;
        if ((saved.actions[ref] ?? false) !== (draft.actions[ref] ?? false)) {
          if (draft.actions[ref]) actionsOn++;
          else actionsOff++;
        }
      }
    }
    return { pagesOn, pagesOff, actionsOn, actionsOff };
  }, [pages, saved, draft]);

  const dirty = diff.pagesOn + diff.pagesOff + diff.actionsOn + diff.actionsOff > 0;
  const irreducible = isIrreducibleRole(roleMeta?.key);
  const readOnly = (roleMeta?.protected ?? roleMeta?.isSystem ?? false) || irreducible;

  const save = async () => {
    if (!selectedId || !dirty) return;

    const changes = diff.pagesOn + diff.pagesOff + diff.actionsOn + diff.actionsOff;
    const ok = await confirmAction({
      title: t("roles.confirmTitle"),
      message: `${t("roles.confirmBody")
        .replace("{count}", String(changes))
        .replace("{role}", roleMeta ? roleLabel(roleMeta.key, locale, roleMeta.name) : "")}\n${t("roles.unsavedSummary")
        .replace("{on}", String(diff.pagesOn + diff.actionsOn))
        .replace("{off}", String(diff.pagesOff + diff.actionsOff))}`,
    });
    if (!ok) {
      toast.info(t("common.cancelledNotice"));
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/roles/${selectedId}/permissions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pages: draft.pages, actions: draft.actions }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(apiErrorMessage(data, t, "roles.saveFailed"));
        return;
      }

      // Re-read so the baseline matches what the server actually stored.
      const fresh = await fetch(`/api/roles/${selectedId}/permissions`, { cache: "no-store" });
      if (fresh.ok) {
        const payload = (await fresh.json()) as { pages: MatrixPage[] };
        const next = emptyMatrix(payload.pages);
        setSaved(next);
        setDraft(next);
      }

      const result = data as {
        pagesEnabled: number;
        pagesDisabled: number;
        actionsEnabled: number;
        actionsDisabled: number;
      };
      const parts = [
        t("roles.savedPages")
          .replace("{on}", String(result.pagesEnabled))
          .replace("{off}", String(result.pagesDisabled)),
        t("roles.savedActions")
          .replace("{on}", String(result.actionsEnabled))
          .replace("{off}", String(result.actionsDisabled)),
      ].join(" — ");
      toast.success(
        result.pagesEnabled + result.actionsEnabled + result.pagesDisabled + result.actionsDisabled === 0
          ? t("roles.savedNothing")
          : parts
      );
      void loadRoles();
    } finally {
      setSaving(false);
    }
  };

  const openCreate = () => {
    setNewRole({ name: "", key: "", description: "", copyFromKey: "" });
    setCreateError("");
    setShowCreate(true);
  };

  const handleCreateRole = async () => {
    if (createBusy) return;
    const name = newRole.name.trim();
    const key = newRole.key.trim().toLowerCase();
    if (!name) {
      setCreateError(t("ui.enterTheRoleNameFirst"));
      return;
    }
    if (!/^[a-z0-9_]+$/.test(key)) {
      setCreateError(t("ui.theRoleKeyIsNot"));
      return;
    }
    setCreateBusy(true);
    setCreateError("");
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          key,
          description: newRole.description.trim(),
          copyFromKey: newRole.copyFromKey || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = (data && typeof data.error === "string" && data.error) || t("ui.couldNotCreateTheRole");
        setCreateError(message);
        toast.error(message);
        return;
      }
      toast.success(t("ui.roleP1WasCreatedOpen", { p1: name }));
      setShowCreate(false);
      await loadRoles();
      if (data?.id) setSelectedId(data.id);
    } catch {
      const message = t("ui.couldNotReachTheServer_3");
      setCreateError(message);
      toast.error(message);
    } finally {
      setCreateBusy(false);
    }
  };

  const selectedRole = roles.find((role) => role.id === selectedId) ?? null;

  const openRename = () => {
    if (!selectedRole || selectedRole.protected) return;
    setRenameDraft({ name: selectedRole.name, description: "" });
    setRenameError("");
    setRenameOpen(true);
  };

  const handleRename = async () => {
    if (!selectedRole || renameBusy) return;
    const name = renameDraft.name.trim();
    if (!name) {
      setRenameError(t("ui.enterTheRoleNameFirst"));
      return;
    }
    setRenameBusy(true);
    setRenameError("");
    try {
      const res = await fetch(`/api/roles/${selectedRole.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description: renameDraft.description.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = (data && typeof data.error === "string" && data.error) || t("ui.couldNotEditTheRole");
        setRenameError(message);
        toast.error(message);
        return;
      }
      toast.success(t("ui.theRoleWasChangedTo", { p1: name }));
      setRenameOpen(false);
      await loadRoles();
    } catch {
      const message = t("ui.couldNotReachTheServer_4");
      setRenameError(message);
      toast.error(message);
    } finally {
      setRenameBusy(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!selectedRole || selectedRole.protected) return;
    const ok = await confirmAction({
      title: t("ui.deleteTheRole"),
      message: t("ui.areYouSureYouWant_16", { p1: selectedRole.name }),
      confirmLabel: t("ui.deleteTheRole"),
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/roles/${selectedRole.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // A role someone still holds is refused with the count, so the message
        // says what to do rather than "failed".
        const message =
          data?.code === "ROLE_IN_USE" && typeof data.userCount === "number"
            ? t("ui.theRoleIsAssignedTo", { p1: data.userCount })
            : (data && typeof data.error === "string" && data.error) || t("ui.couldNotDeleteTheRole");
        toast.error(message);
        return;
      }
      toast.success(t("ui.theRoleWasDeleted"));
      await loadRoles();
    } catch {
      toast.error(t("ui.couldNotReachTheServer_5"));
    }
  };

  if (loading) {
    return <PrinterLoader fullScreen label={t("roles.loading")} />;
  }

  if (loadError) {
    return (
      <div className="p-6">
        <p
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700
            dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          {t("roles.unauthorized")} — {t("roles.loadFailed")}
        </p>
      </div>
    );
  }

  /**
   * Momen's sheet: the whole matrix on one landscape page, one column per role,
   * because the screen shows a single role at a time and the question he asks
   * is "who can do what", not "what can this role do". Rows are page + action;
   * a cell is ✓ when that role holds it.
   */
  const buildMatrixSheet = async () => {
    const roleColumns = roles;
    const perRole = await Promise.all(
      roleColumns.map(async (role) => {
        const res = await fetch(`/api/roles/${role.id}/permissions`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        const pages: MatrixPage[] = Array.isArray(body?.pages) ? body.pages : [];
        const allowed = new Set<string>();
        for (const page of pages) {
          if (page.canView) allowed.add(`${page.key}:view`);
          for (const action of page.actions) {
            if (action.isAllowed) allowed.add(`${page.key}:${action.key}`);
          }
        }
        return { name: role.name, allowed, pages };
      }),
    );
    const basePages: MatrixPage[] = [...(perRole[0]?.pages ?? [])].sort(
      (a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.sortOrder - b.sortOrder,
    );
    const actionLabels = ACTION_LABELS[locale === "en" ? "en" : "ar"];
    const headers = [t("ui.page"), ...perRole.map((role) => role.name)];
    const rows: string[][] = [];
    for (const page of basePages) {
      const keys = page.actions.length > 0 ? page.actions.map((action) => action.key) : ["view"];
      for (const key of keys) {
        const label = key === "view" ? page.name : `‹ ${actionLabels[key as ActionKey] ?? key}`;
        rows.push([
          label,
          ...perRole.map((role) => (role.allowed.has(`${page.key}:${key}`) ? "✓" : "—")),
        ]);
      }
    }
    return { headers, rows };
  };

  const printMatrix = async () => {
    const sheet = await buildMatrixSheet();
    await printHtmlDocument(
      buildPrintTable(t("roles.title"), sheet.headers, sheet.rows, locale, [
        { label: t("ui.rowsPrinted"), value: String(sheet.rows.length) },
      ]),
      t("roles.title"),
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-50"><SectionIcon section="discrepancies" size="sm" />{t("roles.title")}</h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{t("roles.subtitle")}</p>
        </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void printMatrix()}
              disabled={roles.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
            >
              <Printer size={15} /> {t("common.print")}
            </button>
            <ExportButton filename="roles-matrix" getExport={buildMatrixSheet} disabled={roles.length === 0} />
          </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCreate}
            className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-blue-700"
          >
            {t("ui.addARole")}
          </button>
        {selectedRole && !selectedRole.protected && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openRename}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {t("ui.editTheRole")}
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteRole()}
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-100"
            >
              {t("ui.deleteTheRole")}
            </button>
          </div>
        )}
        {roles.length > 0 && (
          <div className="flex items-center gap-2">
            <label
              htmlFor="roles-role-picker"
              className="text-sm text-slate-500 dark:text-slate-400"
            >
              {t("roles.roleLabel")}
            </label>
            <select
              id="roles-role-picker"
              value={selectedId ?? ""}
              onChange={(event) => setSelectedId(event.target.value)}
              className="min-w-[12rem] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium
                text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100
                dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-blue-950"
            >
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {roleLabel(role.key, locale, role.name)} ({role.pageCount})
                </option>
              ))}
            </select>
          </div>
        )}
        </div>
      </div>

      <FormModal open={renameOpen} onClose={() => { if (!renameBusy) setRenameOpen(false); }} title={t("ui.editTheRoleP1", { p1: selectedRole?.name ?? "" })}>
        <div className="space-y-4 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.roleName")}</span>
            <input
              value={renameDraft.name}
              onChange={(e) => setRenameDraft((prev) => ({ ...prev, name: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.descriptionOptional")}</span>
            <input
              value={renameDraft.description}
              onChange={(e) => setRenameDraft((prev) => ({ ...prev, description: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          {renameError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
              {renameError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              disabled={renameBusy}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void handleRename()}
              disabled={renameBusy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {renameBusy ? t("ui.saving_2") : t("ui.save")}
            </button>
          </div>
        </div>
      </FormModal>

      <FormModal open={showCreate} onClose={() => { if (!createBusy) setShowCreate(false); }} title={t("ui.addANewRole")}>
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
            {t("ui.theNewRoleStartsWith")}
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.roleName")}</span>
            <input
              value={newRole.name}
              onChange={(e) => setNewRole((prev) => ({ ...prev, name: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
              placeholder={t("ui.exampleWarehouseSupervisor")}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.keyEnglish")}</span>
            <input
              value={newRole.key}
              onChange={(e) => setNewRole((prev) => ({ ...prev, key: e.target.value.toLowerCase() }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
              dir="ltr"
              placeholder="storekeeper"
            />
            <span className="mt-1 block text-[11px] text-slate-500">{t("ui.lowercaseEnglishLettersDigitsAnd")}</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.startsWithThePermissions")}</span>
            <select
              value={newRole.copyFromKey}
              onChange={(e) => setNewRole((prev) => ({ ...prev, copyFromKey: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="">{t("ui.noPermissionsAddThemFrom")}</option>
              {roles.map((role) => (
                <option key={role.id} value={role.key}>
                  {roleLabel(role.key, locale, role.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t("ui.descriptionOptional")}</span>
            <input
              value={newRole.description}
              onChange={(e) => setNewRole((prev) => ({ ...prev, description: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          {createError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
              {createError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              disabled={createBusy}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void handleCreateRole()}
              disabled={createBusy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {createBusy ? t("ui.creating") : t("ui.createTheRole")}
            </button>
          </div>
        </div>
      </FormModal>

      {matrixLoading ? (
        <PrinterLoader label={t("roles.matrixLoading")} />
      ) : roles.length === 0 || !selectedId ? (
        <p
          className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm
            text-slate-500 dark:border-slate-700 dark:text-slate-400"
        >
          {t("roles.noPagesInRole")}
        </p>
      ) : (
        <>
          {irreducible && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800" role="status">
              {t("ui.thisRoleIsProtectedWith")}
            </div>
          )}
          <PermissionsMatrix
            pages={pages}
            state={draft}
            onChange={setDraft}
            readOnly={readOnly}
          />

          {/* Save bar — pinned to the bottom of the window, not to the end of
              the matrix. The matrix is long enough that anything at its foot is
              invisible until the user scrolls all the way down, which is how a
              page with 336 checkboxes came to look like it had no save at all. */}
          {readOnly && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700" role="status">
              {t("roles.readOnlyRoleNotice")}
            </div>
          )}

          {!readOnly && (
            <div
              className="fixed inset-x-2 bottom-2 z-40 rounded-xl border border-amber-300 bg-amber-50/95
                p-3 shadow-xl backdrop-blur dark:border-amber-700 dark:bg-amber-950/95 sm:inset-x-6 sm:bottom-3"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
                  {dirty
                    ? `${t("roles.unsavedChanges")} — ${t("roles.unsavedSummary")
                        .replace("{on}", String(diff.pagesOn + diff.actionsOn))
                        .replace("{off}", String(diff.pagesOff + diff.actionsOff))}`
                    : t("roles.noChangesYet")}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft(saved)}
                    disabled={!dirty || saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300
                      bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50
                      dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Undo2 size={15} />
                    {t("roles.discard")}
                  </button>
                  <button
                    type="button"
                    onClick={save}
                    disabled={saving || !dirty}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg
                      bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition
                      hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
                  >
                    <Save size={15} />
                    {saving ? t("roles.saving") : t("roles.save")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Per-user financial-report access, shown below the role matrix so the
          most common task — toggling a role — stays at the top. */}
      <CompanyAccessSection />

      {/* Role administration sits below the matrix so the most-used screen —
          adjusting permissions — stays at the top. */}
      <details className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <summary
          className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm
            font-semibold text-slate-800 dark:text-slate-200"
        >
          {t("roles.manageRoles")}
        </summary>
        <div className="border-t border-slate-100 p-4 dark:border-slate-800">
          <RolesList roles={roles} onOpen={(role) => setSelectedId(role.id)} onChanged={loadRoles} />
        </div>
      </details>
    </div>
  );
}
