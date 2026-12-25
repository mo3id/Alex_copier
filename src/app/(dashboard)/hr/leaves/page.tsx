"use client";

import { useCallback, useEffect, useState, useTransition, useMemo } from "react";
import { formatNumberByLocale } from "@/lib/format-number";
import { leaveStatusLabel } from "@/lib/hr-labels";
import { formatEgyptDateISO } from "@/lib/datetime";
import { useI18n } from "@/i18n/context";
import { errorMessage } from "@/lib/prisma-errors";
import PrinterLoader from "@/components/PrinterLoader";
import SearchInput from "@/components/SearchInput";
import Pagination from "@/components/Pagination";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useConfirm, useToast } from "@/components/UIProvider";
import { Calendar, Plus, CheckCircle2, XCircle, Clock, Trash2 } from "lucide-react";
import { usePermissions } from "@/components/PermissionsProvider";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import DateField from "@/components/DateField";
import { egyptTodayISO } from "@/lib/datetime";

interface Employee {
  id: string;
  code: string;
  fullName: string;
  fullNameAr?: string | null;
  annualLeaveBalance?: number | null;
}

interface LeaveRequest {
  id: string;
  employeeId: string;
  category: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason?: string | null;
  status: string;
  rejectReason?: string | null;
  approvedBy?: string | null;
  createdAt: string;
  Employee?: Employee | null;
}

export default function LeavesPage() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();

  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  // The screen is readable by roles that may not act on it, so the new request
  // and the per-row actions follow the hrLeaves matrix.
  const { canAct } = usePermissions();
  const canAdd = canAct("hrLeaves", "add");
  const canEdit = canAct("hrLeaves", "edit");
  const canDelete = canAct("hrLeaves", "delete");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const PAGE_SIZE = 25;

  const [showAddModal, setShowAddModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState<LeaveRequest | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState("");
  // A date mistake belongs next to the dates, not at the top of the dialog.
  const [dateError, setDateError] = useState("");

  const [formData, setFormData] = useState({
    employeeId: "",
    category: "ANNUAL",
    startDate: egyptTodayISO(),
    endDate: egyptTodayISO(),
    reason: "",
  });

  // A promise chain rather than `async`/`await`: the mount effect calls this, and
  // a direct async call from an effect body is a second synchronous render pass
  // (the `setState`-in-effect rule). Here every state change lands in a
  // callback, so the first paint happens once.
  //
  // `loading` already starts true, so only the reload path flips it on; doing it
  // here instead would set state synchronously inside the mount effect.
  const fetchData = useCallback(() => {
    Promise.all([
      fetch("/api/hr/leaves", { cache: "no-store" }),
      fetch("/api/hr/employees", { cache: "no-store" }),
    ])
      .then(async ([lRes, eRes]) => {
        if (lRes.ok) setLeaves(await lRes.json());
        if (eRes.ok) setEmployees(await eRes.json());
      })
      .catch((err: unknown) => {
        console.error("Error loading leaves:", err);
        toastError(t("hr.leaves.toastLoadFailed"));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [t, toastError]);

  // Refetches after a save or a review decision, where the list should show its
  // spinner again.
  const reload = () => {
    setLoading(true);
    fetchData();
  };

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleOpenAddModal = () => {
    setFormError("");
    setFormData({
      employeeId: employees[0]?.id || "",
      category: "ANNUAL",
      startDate: egyptTodayISO(),
      endDate: egyptTodayISO(),
      reason: "",
    });
    setShowAddModal(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setFormError("");

    setDateError("");
    if (!formData.employeeId || !formData.startDate || !formData.endDate) {
      setFormError(t("hr.leaves.validFill"));
      return;
    }
    if (formData.endDate < formData.startDate) {
      setDateError(t("hr.leaves.dateRangeInvalid"));
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch("/api/hr/leaves", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formData),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("hr.leaves.toastAddFailed"));

        toastSuccess(t("hr.leaves.toastAdded"));
        setShowAddModal(false);
        reload();
      } catch (err) {
        setFormError(errorMessage(err, t("hr.leaves.toastAddError")));
      }
    });
  };

  const handleApprove = async (leave: LeaveRequest) => {
    const empName = leave.Employee?.fullNameAr || leave.Employee?.fullName || "—";
    const empCode = leave.Employee?.code ? ` (${leave.Employee.code})` : "";
    const empFromList = employees.find((e) => e.id === leave.employeeId);
    const currentBalance = Number(
      leave.Employee?.annualLeaveBalance ?? empFromList?.annualLeaveBalance ?? 0,
    );
    const afterBalance = currentBalance - Number(leave.daysCount || 0);
    const dateFmt = locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
    const fromStr = new Date(leave.startDate).toLocaleDateString(dateFmt);
    const toStr = new Date(leave.endDate).toLocaleDateString(dateFmt);
    const balanceLine =
      leave.category === "UNPAID"
        ? t("ui.availableBalanceP1DaysUnpaid", { p1: currentBalance })
        : t("ui.availableBalanceP1DaysBalance", { p1: currentBalance, p2: afterBalance, p3: afterBalance < 0 ? t("ui.warningTheAvailableBalanceIs") : "" });

    const ok = await confirmAction({
      title: t("hr.leaves.approveConfirmTitle"),
      message: t("ui.p1EmployeeP2P3Leave", { p1: t("hr.leaves.approveConfirmMsg"), p2: empName, p3: empCode, p4: getLeaveTypeLabel(leave.category), p5: fromStr, p6: toStr, p7: leave.daysCount, p8: balanceLine }),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/leaves", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: leave.id, action: "approve" }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || t("hr.leaves.toastApproveFailed"));
      }

      toastSuccess(t("hr.leaves.toastApproved"));
      reload();
    } catch (err) {
      toastError(errorMessage(err, t("hr.leaves.toastApproveError")));
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!showRejectModal) return;

    startTransition(async () => {
      try {
        const res = await fetch("/api/hr/leaves", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: showRejectModal.id,
            action: "reject",
            rejectReason: rejectReasonInput,
          }),
        });

        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || t("hr.leaves.toastRejectFailed"));
        }

        toastSuccess(t("hr.leaves.toastRejected"));
        setShowRejectModal(null);
        setRejectReasonInput("");
        reload();
      } catch (err) {
        toastError(errorMessage(err, t("hr.leaves.toastRejectError")));
      }
    });
  };

  const handleDelete = async (leave: LeaveRequest) => {
    // A rejected or cancelled request holds no balance, so it is a plain
    // delete; a pending or approved one goes through the same guarded dialog.
    if (leave.status !== "PENDING" && leave.status !== "APPROVED") {
      const ok = await confirmAction({
        title: t("common.delete"),
        message: `${t("common.deleteConfirm")} — ${leave.Employee?.fullNameAr || leave.Employee?.fullName || ""}`,
        confirmLabel: t("common.delete"),
      });
      if (!ok) return;
      const res = await fetch("/api/hr/leaves", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: leave.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || t("common.error"));
        return;
      }
      toastSuccess(t("common.deletedSuccessfully"));
      reload();
      return;
    }
    const reversing = leave.status === "APPROVED";
    const ok = await confirmAction({
      title: reversing ? t("ui.cancelTheLeave") : t("common.delete"),
      message: reversing
        ? t("ui.theApprovedLeaveWillBe", { p1: leave.daysCount, p2: leave.Employee?.fullNameAr || leave.Employee?.fullName || "" })
        : `${t("common.deleteConfirm")} — ${leave.Employee?.fullNameAr || leave.Employee?.fullName || ""}`,
      confirmLabel: reversing ? t("ui.cancelTheLeave") : t("common.delete"),
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/hr/leaves", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: leave.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || t("common.error"));
      toastSuccess(t("common.deletedSuccessfully"));
      reload();
    } catch (err) {
      toastError(errorMessage(err, t("common.error")));
    }
  };

  const filtered = leaves.filter((l) => {
    const empName = l.Employee?.fullNameAr || l.Employee?.fullName || "";
    const empCode = l.Employee?.code || "";
    const matchesSearch = !search || empName.toLowerCase().includes(search.toLowerCase()) || empCode.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = !statusFilter || l.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Counted over the filtered rows, so a status filter and the cards agree.
  const stats = useMemo(() => {
    return {
      total: filtered.length,
      pending: filtered.filter((l) => l.status === "PENDING").length,
      approved: filtered.filter((l) => l.status === "APPROVED").length,
      rejected: filtered.filter((l) => l.status === "REJECTED").length,
    };
  }, [filtered]);

  const getLeaveTypeLabel = (cat: string) => {
    switch (cat) {
      case "ANNUAL": return t("hr.leaves.typeAnnual");
      case "SICK": return t("hr.leaves.typeSick");
      case "UNPAID": return t("hr.leaves.typeUnpaid");
      case "EMERGENCY": return t("hr.leaves.typeEmergency");
      case "MATERNITY": return t("hr.leaves.typeMaternity");
      case "OTHER": return t("hr.leaves.typeOther");
      default: return cat;
    }
  };

  if (loading) return <PrinterLoader label={t("hr.leaves.loading")} />;

  return (
    <div dir={dir} className="space-y-6">
      {/* Page Header */}
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${SECTION_THEME.payroll.surface} p-6 rounded-xl shadow-sm border ${SECTION_THEME.payroll.border}`}>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><SectionIcon section="payroll" size="sm" />
            {t("hr.leaves.title")}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {t("hr.leaves.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onRefresh={fetchData} refreshing={loading} />
          <TablePrintButton page="hrLeaves" title={"الإجازات"} filename="hr-leaves" getRows={() => ({
              headers: [t("hr.leaves.exportCode"), t("hr.leaves.exportName"), t("hr.leaves.exportType"), t("hr.leaves.exportFrom"), t("hr.leaves.exportTo"), t("hr.leaves.exportDays"), t("hr.leaves.exportStatus")],
              rows: filtered.map((l) => [
                l.Employee?.code || "",
                l.Employee?.fullNameAr || l.Employee?.fullName || "",
                getLeaveTypeLabel(l.category),
                formatEgyptDateISO(l.startDate),
                formatEgyptDateISO(l.endDate),
                String(l.daysCount),
                leaveStatusLabel(t, l.status),
              ]),
            })} />
          <ExportButton
            filename="leaves_export" columnTypes={["text", "text", "text", "date", "date", "number", "text"]}
            getExport={() => ({
              headers: [t("hr.leaves.exportCode"), t("hr.leaves.exportName"), t("hr.leaves.exportType"), t("hr.leaves.exportFrom"), t("hr.leaves.exportTo"), t("hr.leaves.exportDays"), t("hr.leaves.exportStatus")],
              rows: filtered.map((l) => [
                l.Employee?.code || "",
                l.Employee?.fullNameAr || l.Employee?.fullName || "",
                getLeaveTypeLabel(l.category),
                formatEgyptDateISO(l.startDate),
                formatEgyptDateISO(l.endDate),
                String(l.daysCount),
                leaveStatusLabel(t, l.status),
              ]),
            })}
          />
          {canAdd && (
          <button
            onClick={handleOpenAddModal}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
          >
            <Plus size={18} className="shrink-0" />
            {t("hr.leaves.newRequest")}
          </button>
          )}
        </div>
      </div>

      <StatsCards
        section="payroll"
        columns={4}
        stats={[
          { label: t("hr.leaves.statTotal"), value: formatNumberByLocale(stats.total, locale), icon: <Calendar size={18} />, tone: "sky" },
          { label: t("hr.leaves.statPending"), value: formatNumberByLocale(stats.pending, locale), icon: <Clock size={18} />, tone: "amber" },
          { label: t("hr.leaves.statApproved"), value: formatNumberByLocale(stats.approved, locale), icon: <CheckCircle2 size={18} />, tone: "green" },
          { label: t("hr.leaves.statRejected"), value: formatNumberByLocale(stats.rejected, locale), icon: <XCircle size={18} />, tone: "rose" },
        ]}
      />

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <SearchInput
          value={search}
          onChange={(v) => { setSearch(v); setPage(1); }}
          placeholder={t("hr.leaves.searchPlaceholder")}
        />
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="min-w-[10rem] border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-700 focus:ring-2 focus:ring-blue-500"
        >
          <option value="">{t("hr.leaves.allStatuses")}</option>
          <option value="PENDING">{t("hr.leaves.filterPending")}</option>
          <option value="APPROVED">{t("hr.leaves.filterApproved")}</option>
          <option value="REJECTED">{t("hr.leaves.filterRejected")}</option>
        </select>
      </div>

      {/* Leaves Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
              <tr>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thEmployee")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thType")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thPeriod")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thDays")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thReason")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.leaves.thStatus")}</th>
                <th className="p-3 font-semibold text-center">{t("hr.leaves.thActions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-gray-500">
                    {t("hr.leaves.noMatch")}
                  </td>
                </tr>
              ) : (
                paged.map((l) => (
                  <tr key={l.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-3">
                      <div className="font-bold text-gray-900">{l.Employee?.fullNameAr || l.Employee?.fullName}</div>
                      <div className="text-xs text-gray-500"><span dir="ltr">{l.Employee?.code}</span></div>
                    </td>
                    <td className="p-3 font-medium text-gray-800">
                      {getLeaveTypeLabel(l.category)}
                    </td>
                    <td className="p-3 text-gray-700">
                      <div>{t("hr.leaves.from")} <span dir="ltr">{new Date(l.startDate).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB")}</span></div>
                      <div>{t("hr.leaves.to")} <span dir="ltr">{new Date(l.endDate).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB")}</span></div>
                    </td>
                    <td className="p-3">
                      <span className="font-extrabold text-blue-700 bg-blue-50 px-2.5 py-1 rounded whitespace-nowrap">
                        {formatNumberByLocale(l.daysCount, locale)} {t("hr.leaves.day")}
                      </span>
                    </td>
                    <td className="p-3 text-gray-600 max-w-xs truncate">
                      {l.reason || "-"}
                      {l.rejectReason && (
                        <div className="text-xs text-rose-600 mt-0.5">{t("hr.leaves.rejectReasonPrefix")}{l.rejectReason}</div>
                      )}
                    </td>
                    <td className="p-3">
                      {l.status === "PENDING" && (
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 flex items-center gap-1 w-fit whitespace-nowrap">
                          <Clock size={14} className="shrink-0" /> {leaveStatusLabel(t, l.status)}
                        </span>
                      )}
                      {l.status === "APPROVED" && (
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1 w-fit whitespace-nowrap">
                          <CheckCircle2 size={14} className="shrink-0" /> {leaveStatusLabel(t, l.status)}
                        </span>
                      )}
                      {l.status === "REJECTED" && (
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 flex items-center gap-1 w-fit whitespace-nowrap">
                          <XCircle size={14} className="shrink-0" /> {leaveStatusLabel(t, l.status)}
                        </span>
                      )}
                      {l.status === "CANCELLED" && (
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 whitespace-nowrap">
                          {leaveStatusLabel(t, l.status)}
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-center">
                      {l.status === "PENDING" && (canEdit || canDelete) ? (
                        <div className="flex items-center justify-center gap-2">
                          {canEdit && <button
                            onClick={() => handleApprove(l)}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-bold transition-colors"
                          >
                            {t("hr.leaves.actionApprove")}
                          </button>}
                          {canEdit && <button
                            onClick={() => { setShowRejectModal(l); setRejectReasonInput(""); }}
                            className="bg-rose-600 hover:bg-rose-700 text-white text-xs px-3 py-1.5 rounded-lg font-bold transition-colors"
                          >
                            {t("hr.leaves.actionReject")}
                          </button>}
                          {canDelete && <button
                            onClick={() => void handleDelete(l)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-50"
                            title={t("common.delete")}
                          >
                            <Trash2 size={13} />{t("common.delete")}
                          </button>}
                        </div>
                      ) : l.status === "APPROVED" ? (
                        canDelete ? (
                          <button
                            onClick={() => void handleDelete(l)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-50"
                            title={t("ui.cancelTheLeaveAndReturn")}
                          >
                            <Trash2 size={13} />{t("ui.cancelTheLeave")}
                          </button>
                        ) : null
                      ) : canDelete ? (
                        // A rejected or cancelled leave had no action at all, so
                        // a request reviewed by mistake could never be removed
                        // from the screen. Deleting it is safe: the balance was
                        // never deducted for a leave that was not approved.
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => void handleDelete(l)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-50"
                            title={t("ui.deleteTheRequestFromThe")}
                          >
                            <Trash2 size={13} />{t("common.delete")}
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={safePage}
          totalPages={totalPages}
          onPageChange={setPage}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
        />
      </div>

      {/* Add Leave Modal */}
      {showAddModal && (
        <FormModal
          open={showAddModal}
          onClose={() => setShowAddModal(false)}
          title={t("hr.leaves.addModalTitle")}
        >
          <form noValidate onSubmit={handleAddSubmit} className="space-y-4">
            {formError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm font-medium">
                {formError}
              </div>
            )}

            <div>
              <label htmlFor="labelEmployee" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.labelEmployee")}</label>
              <select id="labelEmployee"
                required
                value={formData.employeeId}
                onChange={(e) => setFormData({ ...formData, employeeId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t("hr.leaves.selectEmployee")}</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.code} - {e.fullNameAr || e.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="labelType" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.labelType")}</label>
              <select id="labelType"
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
              >
                <option value="ANNUAL">{t("hr.leaves.typeAnnual")}</option>
                <option value="SICK">{t("hr.leaves.typeSick")}</option>
                <option value="EMERGENCY">{t("hr.leaves.typeEmergency")}</option>
                <option value="UNPAID">{t("hr.leaves.typeUnpaid")}</option>
                <option value="MATERNITY">{t("hr.leaves.typeMaternity")}</option>
                <option value="OTHER">{t("hr.leaves.typeOther")}</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="labelStartDate" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.labelStartDate")}</label>
                <DateField id="labelStartDate"
                  required
                  value={formData.startDate}
                  onChange={(iso) => setFormData({ ...formData, startDate: iso })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelEndDate" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.labelEndDate")}</label>
                <DateField id="labelEndDate"
                  required
                  value={formData.endDate}
                  onChange={(iso) => setFormData({ ...formData, endDate: iso })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            {dateError && (
              <p className="text-xs font-medium text-rose-600" role="alert">
                {dateError}
              </p>
            )}

            <div>
              <label htmlFor="labelReason" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.labelReason")}</label>
              <textarea id="labelReason"
                rows={3}
                value={formData.reason}
                onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                placeholder={t("hr.leaves.reasonPlaceholder")}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={isPending} label={t("hr.leaves.submitRequest")} />
            </div>
          </form>
        </FormModal>
      )}

      {/* Reject Modal */}
      {showRejectModal && (
        <FormModal
          open={!!showRejectModal}
          onClose={() => setShowRejectModal(null)}
          title={t("hr.leaves.rejectModalTitle")}
        >
          <form noValidate onSubmit={handleRejectSubmit} className="space-y-4">
            <p className="text-sm text-gray-700">
              {t("hr.leaves.rejectIntro")} <strong>{showRejectModal.Employee?.fullNameAr || showRejectModal.Employee?.fullName}</strong>
            </p>

            <div>
              <label htmlFor="rejectReasonLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.leaves.rejectReasonLabel")}</label>
              <textarea id="rejectReasonLabel"
                rows={3}
                required
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-rose-500"
                placeholder={t("hr.leaves.rejectReasonPlaceholder")}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setShowRejectModal(null)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={isPending} label={t("hr.leaves.confirmReject")} className="bg-rose-600 hover:bg-rose-700 text-white" />
            </div>
          </form>
        </FormModal>
      )}
    </div>
  );
}
