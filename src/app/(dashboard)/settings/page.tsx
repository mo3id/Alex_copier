"use client";

import { useState, useEffect, useMemo } from "react";
import { formatCountAr } from "@/lib/format-number";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/context";
import { useSessionUser } from "@/components/SessionUserProvider";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import Pagination from "@/components/Pagination";
import PrinterLoader from "@/components/PrinterLoader";
import StatsCards from "@/components/StatsCards";
import { useConfirm, useToast } from "@/components/UIProvider";
import AccountingMappingCard from "@/components/AccountingMappingCard";
import { apiErrorMessage } from "@/lib/api-client";
import { Plus, Pencil, Power, Eye, EyeOff, X, Trash2, Save, AlertTriangle, Users, UserCheck, Wrench, UserX, BellOff, Server, Percent, Loader2 } from "lucide-react";
import SubmitButton from "@/components/SubmitButton";
import FormModal from "@/components/FormModal";
import { DateTimeCell } from "@/components/DateTimeCell";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { Printer } from "lucide-react";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { useSetBackgroundTasksEnabled } from "@/components/BackgroundTasksProvider";

interface RoleOption { id: string; key: string; name: string; isSystem: boolean }

interface User {
  id: string;
  name: string;
  phone: string;
  role: string;
  roleId?: string | null;
  roleRef?: { id: string; key: string; name: string } | null;
  companyId: string | null;
  isActive: boolean;
  /** Whether the account can sign in with a password (always true in practice). */
  hasPassword?: boolean;
  /** Whether that password can be read back, which is what the eye needs. */
  canRevealPassword?: boolean;
  createdAt: string;
}

import { isGroupLevelAdminRole, isRolesAdminRole, ROLES, ROLE_LABELS_AR } from "@/lib/permissions";
import { CUSTOM_ROLE_PREFIX, roleValueOf } from "@/lib/user-role-value";
import { FormFieldError } from "@/components/FormFieldError";
import { clearFieldError, contactFieldErrors, fieldErrorsFrom, type FieldErrors } from "@/lib/contact-field-errors";
import RowAction from "@/components/RowAction";
import { SectionIcon } from "@/components/design/PageSurface";

const ROLE_BADGES: Record<string, string> = {
  GENERAL_MANAGER: "bg-purple-100 text-purple-800",
  COMPANY_MANAGER: "bg-blue-100 text-blue-800",
  ACCOUNTANT: "bg-green-100 text-green-800",
  MAINTENANCE_MANAGER: "bg-yellow-100 text-yellow-800",
  WORKSHOP_MANAGER: "bg-orange-100 text-orange-800",
  ENGINEER: "bg-cyan-100 text-cyan-800",
  SALES_EMPLOYEE: "bg-pink-100 text-pink-800",
  HR_MANAGER: "bg-teal-100 text-teal-800",
  EMPLOYEE: "bg-slate-100 text-slate-700",
};

const ALL_ROLES = ROLES;

/** The value the role select holds: an enum role, or `role:<id>` for a role
 *  invented on the roles screen. The screen sends roleId for the second kind,
 *  because that is what permissions are resolved from. */
const roleLabel = (role: string) =>
  (ROLE_LABELS_AR as Record<string, string>)[role] || role;

const emptyForm = {
  name: "",
  phone: "",
  password: "",
  role: "SALES_EMPLOYEE",
  companyId: "",
};

export default function SettingsPage() {
  const { t, dir, locale } = useI18n();
  const router = useRouter();
  const confirmAction = useConfirm();
  const { error: toastError } = useToast();

  const sessionUser = useSessionUser();
  const status = sessionUser.ready ? "authenticated" : "loading";
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const meId = (session?.user as { id?: string })?.id;
  const meRole = (session?.user as { role?: string })?.role;
  const isGeneralManager = meRole === "GENERAL_MANAGER";
  const canAccessUsers = isRolesAdminRole(meRole);
  // The column and the eye exist only for the roles that manage accounts.
  const canViewPasswords = meRole === "GENERAL_MANAGER" || meRole === "ACCOUNTANT" || meRole === "COMPANY_MANAGER";
  // Who may hand out the two manager roles is the server's rule, not the
  // screen's guess: the group-level admins (the general manager and the
  // accountant) may, and the API accepts it from both. The form used to offer
  // them to the general manager alone, so an accountant could not create a
  // company manager from the screen although the server would have allowed it.
  const canAssignManagerRoles = isGroupLevelAdminRole(meRole);
  const assignableRoles = canAssignManagerRoles
    ? ALL_ROLES
    : ALL_ROLES.filter((role) => role !== "GENERAL_MANAGER" && role !== "COMPANY_MANAGER");

  useEffect(() => {
    if (status === "authenticated" && !canAccessUsers) {
      router.replace("/unauthorized");
    }
  }, [status, canAccessUsers, router]);

  const [users, setUsers] = useState<User[]>([]);
  const [companies, setCompanies] = useState<{ id: string; name: string; nameAr?: string | null }[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const loading = !usersLoaded;
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>([]);
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const PAGE_SIZE = 25;

const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [showPassword, setShowPassword] = useState(false);
  /** Revealed passwords, one row at a time. Never part of the list payload. */
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, string>>({});
  // Revealing reads a second endpoint, and that read can take seconds. Without
  // this the button looked dead and got pressed again, which queued a second
  // request for the same value.
  const [revealingPasswords, setRevealingPasswords] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  // A refused field keeps its own line under the input until it is corrected.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notifEnvOverride, setNotifEnvOverride] = useState(false);
  const [notifLoading, setNotifLoading] = useState(true);
  const [notifSaving, setNotifSaving] = useState(false);
  const [backgroundTasksEnabled, setBackgroundTasksEnabled] = useState(false);
  const [backgroundTasksEnvOverride, setBackgroundTasksEnvOverride] = useState(false);
  const [backgroundTasksSaving, setBackgroundTasksSaving] = useState(false);
  const [defaultVatRate, setDefaultVatRate] = useState("14");
  const [vatSaving, setVatSaving] = useState(false);
  const setProviderBackgroundTasksEnabled = useSetBackgroundTasksEnabled();

  // The user list is filtered on the server: the search box and the role
  // filter used to work on rows the browser had already downloaded.
  const usersQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (roleFilter) params.set("role", roleFilter);
    return params.toString();
  }, [search, roleFilter]);

  const fetchUsers = async () => {
    try {
      const res = await fetch(`/api/users?${usersQuery}`);
      const data = await res.json();
      if (res.ok) setUsers(Array.isArray(data) ? data : []);
    } finally {
setUsersLoaded(true);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchUsers, ["users", "engineers"]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usersQuery]);

  useEffect(() => {
    if (usersLoaded) return;
    let cancelled = false;
    fetch("/api/roles")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (!cancelled) setRoleOptions(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        // The enum roles still work; a custom role simply is not offered.
      });
    fetch("/api/users")
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setUsers(Array.isArray(data) ? data : []);
        setUsersLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setUsersLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [usersLoaded]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/companies")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setCompanies(data);
      })
      .catch(() => {});
    fetch("/api/settings/system", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (typeof data?.notificationsEnabled === "boolean") setNotificationsEnabled(data.notificationsEnabled);
        if (typeof data?.envOverride === "boolean") setNotifEnvOverride(data.envOverride);
        if (typeof data?.backgroundTasksEnabled === "boolean") setBackgroundTasksEnabled(data.backgroundTasksEnabled);
        if (typeof data?.backgroundTasksEnvOverride === "boolean") setBackgroundTasksEnvOverride(data.backgroundTasksEnvOverride);
        if (typeof data?.defaultVatRate === "number") setDefaultVatRate(String(data.defaultVatRate));
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setNotifLoading(false); });
    return () => { cancelled = true; };
  }, [isGeneralManager]);

  // The server already applied the search and the role; these are the rows it
  // returned for the current filter.
  const filteredUsers = users;

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedUsers = filteredUsers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openCreate = () => {
    setEditingUser(null);
    // What the select shows has to be what the form holds: without a company in
    // the state the list painted the first company while «حفظ» sent nothing.
    setForm(isGeneralManager ? emptyForm : { ...emptyForm, companyId: companies[0]?.id ?? "" });
    setShowPassword(false);
    setFormError("");
    setFieldErrors({});
    setModalOpen(true);
  };

  const openEdit = (user: User) => {
    setEditingUser(user);
    setForm({
      name: user.name,
      phone: user.phone,
      password: "",
      // The dialog opens on the role the user really has. A built-in role is
      // named by its key: reading its mirrored Role row as a custom role made
      // the select fall back to its first option, «المدير العام», for everyone.
      role: roleValueOf(user),
      companyId: user.companyId || "",
    });
    setShowPassword(false);
    setFormError("");
    setFieldErrors({});
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (saving) return;
    // The company list has no empty choice for anyone but a general manager, so
    // an untouched field showed the first company while the form still held
    // nothing: «حفظ» then did nothing and said nothing. Name the missing field.
    if (!form.companyId && !isGeneralManager) {
      setFormError("اختر الشركة — الحقل مطلوب. المستخدم لازم يكون تابع لشركة واحدة.");
      return;
    }
    // The phone rule answers here first, under the field it refuses.
    const contactErrors = contactFieldErrors({ phone: form.phone });
    if (Object.keys(contactErrors).length > 0) {
      setFieldErrors(contactErrors);
      setFormError("");
      return;
    }
    setFieldErrors({});
    setSaving(true);
    setFormError("");
    try {
      const isEdit = Boolean(editingUser);
      const isCustomRole = form.role.startsWith(CUSTOM_ROLE_PREFIX);
      // A role that did not change is not sent again. Re-sending it made the
      // server refuse a save the accountant was allowed to make (he may not hand
      // out a manager role), and the refusal read as «الحفظ مش بيغيّر الدور».
      const currentRoleValue = editingUser ? roleValueOf(editingUser) : null;
      const roleChanged = !isEdit || form.role !== currentRoleValue;
      const payload: Record<string, unknown> = {
        name: form.name,
        phone: form.phone,
        // A role invented on the roles screen is sent as roleId, which is what
        // permissions are resolved from; the enum list only knows the built-ins.
        ...(roleChanged
          ? isCustomRole
            ? { roleId: form.role.slice(CUSTOM_ROLE_PREFIX.length) }
            : { role: form.role }
          : {}),
        companyId: form.companyId || null,
      };
      if (!isEdit || form.password !== "") payload.password = form.password;

      const res = await fetch(isEdit ? `/api/users/${editingUser!.id}` : "/api/users", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        const named = fieldErrorsFrom(data);
        if (Object.keys(named).length > 0) {
          setFieldErrors(named);
          // Under the field and in a toast: a refusal with no slot to land in
          // would leave the dialog looking saved.
          const first = Object.values(named)[0] ?? "";
          setFormError(first);
          if (first) toastError(first);
          return;
        }
        setFormError(apiErrorMessage(data, t, "settings.actionFailed"));
        return;
      }

setModalOpen(false);
      refresh();
      notifyDataChanged(["users", "engineers"]);
      setBanner({ type: "success", text: t(isEdit ? "settings.userUpdated" : "settings.userCreated") });
    } catch {
      setFormError(t("settings.actionFailed"));
    } finally {
      setSaving(false);
    }
  };

  /**
   * Reveal or hide one account's password.
   *
   * The list only says whether an account has one; the value comes from a
   * separate endpoint that checks the role and is never cached.
   */
  const revealPassword = async (userId: string) => {
    if (revealedPasswords[userId]) {
      setRevealedPasswords((current) => {
        const next = { ...current };
        delete next[userId];
        return next;
      });
      return;
    }
    // One request per click: a second press while the first is still waiting is
    // ignored, not queued.
    if (revealingPasswords[userId]) return;
    setRevealingPasswords((current) => ({ ...current, [userId]: true }));
    try {
      const res = await fetch(`/api/users/${userId}/password`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.password !== "string") {
        toastError(apiErrorMessage(data, t));
        return;
      }
      setRevealedPasswords((current) => ({ ...current, [userId]: data.password }));
    } catch {
      toastError(t("settings.actionFailed"));
    } finally {
      setRevealingPasswords((current) => {
        const next = { ...current };
        delete next[userId];
        return next;
      });
    }
  };

  const toggleStatus = async (user: User) => {
    if (
      !(await confirmAction({
        message: `${t("settings.toggleStatusConfirm")}\n${user.name} — ${user.phone}`,
      }))
    )
      return;
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      if (!res.ok) {
        const data = await res.json();
        setBanner({ type: "error", text: apiErrorMessage(data, t, "settings.actionFailed") });
        return;
      }
setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, isActive: !user.isActive } : u)));
      notifyDataChanged(["users", "engineers"]);
      setBanner({ type: "success", text: t("settings.statusChanged") });
    } catch {
      setBanner({ type: "error", text: t("settings.actionFailed") });
    }
  };

  const handleDelete = async (user: User) => {
    if (user.id === meId) {
      setBanner({ type: "error", text: t("settings.cannotDeleteSelf") });
      return;
    }

    if (!(await confirmAction({ message: `${t("common.deleteConfirm")}\n${user.name} — ${user.phone}` }))) {
      return;
    }

    try {
      const res = await fetch(`/api/users/${user.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);

      if (!res.ok) {
        const msg = apiErrorMessage(data, t, "settings.actionFailed");
        toastError(msg);
        setBanner({
          type: "error",
          text: msg,
        });
        return;
      }

setUsers((prev) => prev.filter((u) => u.id !== user.id));
      notifyDataChanged(["users", "engineers"]);
      setBanner({ type: "success", text: t("common.deletedSuccessfully") });
    } catch {
      setBanner({ type: "error", text: t("settings.actionFailed") });
    }
  };

  const handleBackgroundTasksToggle = async (next: boolean) => {
    setBackgroundTasksSaving(true);
    try {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backgroundTasksEnabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: "error", text: apiErrorMessage(data, t) });
        return;
      }
      const value = Boolean(data.backgroundTasksEnabled);
      setBackgroundTasksEnabled(value);
      setBackgroundTasksEnvOverride(Boolean(data.backgroundTasksEnvOverride));
      setProviderBackgroundTasksEnabled(value);
      setBanner({ type: "success", text: value ? t("ui.backgroundTasksWereStarted") : t("ui.backgroundTasksWereStopped") });
    } catch {
      setBanner({ type: "error", text: t("common.error") });
    } finally {
      setBackgroundTasksSaving(false);
    }
  };

  const handleVatSave = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (vatSaving) return;
    const rate = Number(defaultVatRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setBanner({ type: "error", text: t("ui.theVatRateMustBe") });
      return;
    }
    setVatSaving(true);
    try {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultVatRate: rate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: "error", text: apiErrorMessage(data, t) });
        return;
      }
      setDefaultVatRate(String(data.defaultVatRate ?? rate));
      setBanner({ type: "success", text: t("ui.theDefaultVatRateWas", { p1: data.defaultVatRate ?? rate }) });
    } catch {
      setBanner({ type: "error", text: t("common.error") });
    } finally {
      setVatSaving(false);
    }
  };

  const handleNotificationsToggle = async (next: boolean) => {
    setNotifSaving(true);
    try {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationsEnabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: "error", text: apiErrorMessage(data, t) });
        return;
      }
      setNotificationsEnabled(Boolean(data.notificationsEnabled));
      setNotifEnvOverride(Boolean(data.envOverride));
      setBanner({ type: "success", text: data.notificationsEnabled ? t("ui.systemNotificationsWereTurned") : t("ui.systemNotificationsWereTurnedOff") });
      notifyDataChanged(["notifications"]);
    } catch {
      setBanner({ type: "error", text: t("common.error") });
    } finally {
      setNotifSaving(false);
    }
  };

  if (status === "loading" || !canAccessUsers) {
    return <PrinterLoader fullScreen label="" />;
  }

  // The users table exported but never printed. Both read the same columns so
  // the sheet and the file cannot drift apart.
  const printUsers = async () => {
    const headers = [
      t("settings.fullName"),
      t("settings.colUser"),
      t("settings.colRole"),
      t("settings.colCompany"),
      t("settings.colStatus"),
    ];
    const rows = users.map((u) => [
      u.name,
      u.phone,
      u.roleRef?.name || ROLE_LABELS_AR[u.role as keyof typeof ROLE_LABELS_AR] || u.role,
      companies.find((c) => c.id === u.companyId)?.nameAr
        || companies.find((c) => c.id === u.companyId)?.name
        || t("settings.noCompany"),
      u.isActive ? t("settings.active") : t("settings.inactive"),
    ]);
    await printHtmlDocument(
      buildPrintTable(t("users.title"), headers, rows, locale, [
        { label: t("ui.rowsPrinted"), value: String(rows.length) },
      ]),
      t("users.title"),
    );
  };

  // The role a user already has is always one of the choices, even when this
  // viewer may not hand it out. Without it the select had nothing to show for a
  // company manager and painted the first option instead, so the dialog said
  // «محاسب» about a company manager.
  const roleChoices =
    form.role && !form.role.startsWith(CUSTOM_ROLE_PREFIX) && !assignableRoles.includes(form.role as never)
      ? [...assignableRoles, form.role]
      : assignableRoles;

  return (
    <div dir={dir}>
      <h1 className="text-xl sm:text-2xl font-bold mb-6 flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />{t("users.title")}</h1>

      {users.length > 0 && (
        <div className="mb-6">
          <StatsCards
        section="discrepancies"
            columns={4}
            stats={[
              { label: t("settings.stats.totalUsers"), value: formatCountAr(users.length), icon: <Users size={18} />, tone: "sky" },
              { label: t("settings.stats.activeUsers"), value: formatCountAr(users.filter((u) => u.isActive).length), icon: <UserCheck size={18} />, tone: "green" },
              { label: t("settings.stats.engineers"), value: formatCountAr(users.filter((u) => u.role === "ENGINEER").length), icon: <Wrench size={18} />, tone: "amber" },
              { label: t("settings.stats.inactiveUsers"), value: formatCountAr(users.filter((u) => !u.isActive).length), icon: <UserX size={18} />, tone: "rose" },
            ]}
          />
        </div>
      )}

      <div className="space-y-3">
          {banner && (
            <div
              className={`rounded-lg px-4 py-3 text-sm flex items-center justify-between ${
                banner.type === "success"
                  ? "bg-green-50 text-green-800 border border-green-200"
                  : "bg-red-50 text-red-800 border border-red-200"
              }`}
              role="status"
            >
              <span>{banner.text}</span>
              <button onClick={() => setBanner(null)} className="shrink-0 opacity-60 hover:opacity-100" aria-label="close">
                <X size={16} />
              </button>
            </div>
          )}

          <div className="bg-white rounded-xl shadow-md overflow-hidden">
            <div className="p-5 sm:p-6 border-b bg-slate-50/60">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-800 flex items-center gap-2"><BellOff size={18} /> {t("ui.systemNotifications")}</h2>
                  <p className="mt-1 text-sm text-slate-600">{t("ui.turningNotificationsOffReducesThe")}</p>
                  {notifEnvOverride && <p className="mt-1 text-xs text-amber-700">{t("ui.theNotificationsEnabledEnvironmentVariable")}</p>}
                </div>
                <label className="inline-flex items-center gap-3 rounded-lg border bg-white px-4 py-3 text-sm font-medium">
                  <span>{notificationsEnabled ? t("ui.on") : t("ui.off")}</span>
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={notificationsEnabled}
                    disabled={notifLoading || notifSaving}
                    onChange={(e) => void handleNotificationsToggle(e.target.checked)}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-md overflow-hidden">
            <div className="p-5 sm:p-6 border-b bg-slate-50/60">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-800 flex items-center gap-2"><Server size={18} /> مهام الخلفية والتحديث التلقائي</h2>
                  <p className="mt-1 text-sm text-slate-600">إيقاف التحديث التلقائي والتحديث الدوري يقلل استهلاك السيرفر بشكل كبير. الوضع الافتراضي: متوقفة. شغّلها فقط بعد نقل السيرفر.</p>
                  {backgroundTasksEnvOverride && <p className="mt-1 text-xs text-amber-700">{t("ui.theBackgroundTasksEnabledEnvironment")}</p>}
                </div>
                <label className="inline-flex items-center gap-3 rounded-lg border bg-white px-4 py-3 text-sm font-medium">
                  <span>{backgroundTasksEnabled ? t("ui.on") : t("ui.off")}</span>
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={backgroundTasksEnabled}
                    disabled={notifLoading || backgroundTasksSaving}
                    onChange={(e) => void handleBackgroundTasksToggle(e.target.checked)}
                  />
                </label>
              </div>
            </div>
          </div>

          <AccountingMappingCard companies={companies} />

<div className="bg-white rounded-xl shadow-md overflow-hidden">
            <div className="p-5 sm:p-6 border-b bg-slate-50/60">
              <form onSubmit={handleVatSave} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-800 flex items-center gap-2"><Percent size={18} /> {t("ui.defaultVatRate")}</h2>
                  <p className="mt-1 text-sm text-slate-600">{t("ui.itIsUsedAutomaticallyWhen")}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      aria-label={t("ui.defaultVatRate_2")}
                      value={defaultVatRate}
                      disabled={notifLoading || vatSaving}
                      onChange={(e) => setDefaultVatRate(e.target.value)}
                      dir="ltr"
                      className="w-24 rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm font-medium focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <span className="pointer-events-none absolute inset-y-0 end-2.5 flex items-center text-xs text-slate-500">%</span>
                  </div>
                  <button
                    type="submit"
                    disabled={notifLoading || vatSaving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save size={16} />
                    {vatSaving ? t("ui.saving") : t("ui.save")}
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-md overflow-hidden">
            <div className="p-4 border-b flex flex-col gap-2 md:flex-row md:items-center md:flex-wrap">
              <SearchInput value={search} onChange={setSearch} placeholder={t("settings.usersSearchPlaceholder")} className="md:max-w-md" />
              <FilterSelect
                value={roleFilter}
                onChange={(v) => { setRoleFilter(v); setPage(1); }}
                options={assignableRoles.map((role) => ({ value: role, label: roleLabel(role) }))}
                allLabel={`${t("settings.roleFilter")} — ${t("common.all")}`}
                className="md:w-48"
              />
              {(search !== "" || roleFilter !== "") && (
                <button onClick={() => { setSearch(""); setRoleFilter(""); setPage(1); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
                  {t("common.resetFilters")}
                </button>
              )}
<button
                onClick={openCreate}
                className="md:ms-auto inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <Plus size={18} />
                {t("settings.addUser")}
              </button>
              <RefreshButton onRefresh={refresh} refreshing={refreshing} className="md:ms-2" />
              <button
                type="button"
                onClick={() => void printUsers()}
                disabled={users.length === 0}
                className="md:ms-2 inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Printer size={15} /> {t("ui.print")}
              </button>
              <ExportButton
                filename="users"
                disabled={users.length === 0}
                getExport={() => ({
                  headers: [
                    t("settings.fullName"),
                    t("settings.colUser"),
                    t("settings.colRole"),
                    t("settings.colCompany"),
                    t("settings.colStatus"),
                  ],
                  rows: users.map((u) => [
                    u.name,
                    u.phone,
                    u.roleRef?.name || ROLE_LABELS_AR[u.role as keyof typeof ROLE_LABELS_AR] || u.role,
                    companies.find((c) => c.id === u.companyId)?.nameAr
                      || companies.find((c) => c.id === u.companyId)?.name
                      || t("settings.noCompany"),
                    u.isActive ? t("settings.active") : t("settings.inactive"),
                  ]),
                })}
              />
            </div>

            {loading ? (
              <div className="flex items-center justify-center p-12">
                <PrinterLoader size="sm" label={t("common.loading")} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px]">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settings.colUser")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settings.colRole")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settings.colStatus")}</th>
                      {canViewPasswords && (
                        <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.password")}</th>
                      )}
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500 w-28">{t("common.actions") || ""}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {pagedUsers.map((user) => {
                      const isSelf = user.id === meId;
                      const initials = user.name.trim().slice(0, 2);
                      return (
                        <tr key={user.id} className={`hover:bg-gray-50 ${!user.isActive ? "opacity-60" : ""}`}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ROLE_BADGES[user.role] || "bg-gray-100 text-gray-700"}`}>
                                {initials}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-gray-900 truncate">
                                  {user.name}
                                  {isSelf && (
                                    <span className="ms-2 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 align-middle">
                                      {t("settings.you")}
                                    </span>
                                  )}
                                </p>
                                <p className="text-xs text-gray-500 truncate" dir="ltr">{user.phone}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`inline-flex whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium ${ROLE_BADGES[user.role] || "bg-gray-100 text-gray-700"}`}>
                              {user.roleRef?.name || roleLabel(user.role)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${
                              user.isActive ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"
                            }`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${user.isActive ? "bg-green-500" : "bg-gray-400"}`} />
                              {t(user.isActive ? "settings.active" : "settings.inactive")}
                            </span>
                          </td>
                          {canViewPasswords && (
                            <td className="px-4 py-3 text-sm font-mono text-slate-700 whitespace-nowrap" dir="ltr">
                              <div className="flex items-center gap-2">
                                <span>{revealedPasswords[user.id] ?? "••••••"}</span>
                                {user.canRevealPassword ? (
                                  <button
                                    type="button"
                                    onClick={() => revealPassword(user.id)}
                                    disabled={Boolean(revealingPasswords[user.id])}
                                    aria-busy={Boolean(revealingPasswords[user.id])}
                                    title={
                                      revealingPasswords[user.id]
                                        ? t("ui.showingThePassword")
                                        : revealedPasswords[user.id]
                                          ? t("ui.hideThePassword")
                                          : t("ui.showThePassword")
                                    }
                                    aria-label={
                                      revealingPasswords[user.id]
                                        ? t("ui.showingThePassword")
                                        : revealedPasswords[user.id]
                                          ? t("ui.hideThePassword")
                                          : t("ui.showThePassword")
                                    }
                                    className="text-gray-400 transition hover:text-gray-700 disabled:cursor-wait disabled:opacity-60"
                                  >
                                    {revealingPasswords[user.id] ? (
                                      <Loader2 size={16} className="animate-spin" />
                                    ) : revealedPasswords[user.id] ? (
                                      <EyeOff size={16} />
                                    ) : (
                                      <Eye size={16} />
                                    )}
                                  </button>
                                ) : (
                                  // No readable copy was stored for this
                                  // account, so there is nothing to reveal. The
                                  // way out is to set one, so the cell says that
                                  // and opens the dialog that does it instead of
                                  // showing a dash nobody can act on.
                                  <button
                                    type="button"
                                    onClick={() => openEdit(user)}
                                    title={t("settings.noStoredPassword")}
                                    className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 transition hover:bg-amber-100"
                                  >
                                    {t("settings.setAPassword")}
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                          <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                            <DateTimeCell value={user.createdAt} />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1">
                              <RowAction label={t("settings.editUser")} icon={<Pencil size={18} />} onClick={() => openEdit(user)} tone="primary" />
                              {!isSelf && (
                                <>
                                  <RowAction label={t(user.isActive ? "settings.suspendAction" : "settings.activateAction")} icon={<Power size={18} />} onClick={() => toggleStatus(user)} tone="danger" />
                                  <RowAction label={t("common.delete")} icon={<Trash2 size={18} />} onClick={() => handleDelete(user)} tone="danger" />
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
)}
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={filteredUsers.length}
              pageSize={PAGE_SIZE}
            />
          </div>

        </div>


      <FormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingUser ? t("settings.editUser") : t("settings.newUser")}
      >
        <form noValidate onSubmit={handleSave}>
          <div className="space-y-4">
            <div>
              <label htmlFor="user-name" className="mb-1 block text-sm font-medium text-gray-700">{t("settings.fullName")}</label>
                <input
                  id="user-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none"
                  autoComplete="off"
                />
              </div>

              <div>
                <label htmlFor="user-phone" className="mb-1 block text-sm font-medium text-gray-700">{t("ui.phoneNumber")}</label>
                <input
                  id="user-phone"
                  type="tel"
                  required
                  dir="ltr"
                  inputMode="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(e) => {
                    setForm({ ...form, phone: e.target.value });
                    setFieldErrors((prev) => clearFieldError(prev, "phone"));
                  }}
                  aria-invalid={Boolean(fieldErrors.phone)}
                  aria-describedby={fieldErrors.phone ? "user-phone-error" : undefined}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none"
                  placeholder="01xxxxxxxxx"
                />
                <FormFieldError id="user-phone-error" message={fieldErrors.phone} />
              </div>

              <div>
                <label htmlFor="user-password" className="mb-1 block text-sm font-medium text-gray-700">
                  {t("settings.password")}
                  {editingUser && <span className="block text-xs font-normal text-gray-400">{t("settings.passwordNewHint")}</span>}
                </label>
                <div className="relative">
                  <input
                    id="user-password"
                    type={showPassword ? "text" : "password"}
                    required={!editingUser}
                    minLength={editingUser ? undefined : 6}
                    dir="ltr"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2.5 pr-10 text-sm focus:border-blue-500 focus:outline-none"
                    autoComplete="new-password"
                    placeholder={editingUser ? "••••••••" : ""}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    title={t(showPassword ? "settings.hidePassword" : "settings.showPassword")}
                    aria-label={t(showPassword ? "settings.hidePassword" : "settings.showPassword")}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                {!editingUser && <p className="mt-1 text-xs text-gray-400">{t("settings.passwordMin")}</p>}
              </div>

              <div>
                <label htmlFor="user-role" className="mb-1 block text-sm font-medium text-gray-700">{t("settings.colRole")}</label>
                <select
                  id="user-role"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                  disabled={Boolean(editingUser) && editingUser!.id === meId}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-100"
                >
                  {roleChoices.map((role) => (
                    <option key={role} value={role}>
                      {roleLabel(role)}
                      {!assignableRoles.includes(role as never) ? ` — ${t("settings.roleNeedsGeneralManager")}` : ""}
                    </option>
                  ))}
                  {roleOptions
                    .filter((role) => !ALL_ROLES.includes(role.key as never))
                    .map((role) => (
                      <option key={role.id} value={`${CUSTOM_ROLE_PREFIX}${role.id}`}>{role.name}</option>
                    ))}
                </select>
              </div>

              <div>
                <label htmlFor="user-company" className="mb-1 block text-sm font-medium text-gray-700">{t("ui.company_3")}</label>
                <select
                  id="user-company"
                  value={form.companyId}
                  onChange={(e) => setForm({ ...form, companyId: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none"
                >
                  {isGeneralManager && <option value="">{t("ui.noCompanyGroupLevel")}</option>}
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {formError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700" role="alert">
                {formError}
              </div>
            )}

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
</div>
        </form>
      </FormModal>
    </div>
  );
}
