"use client";

import { useCallback, useEffect, useRef, useState, useTransition, useMemo, Suspense } from "react";
import { formatNumberByLocale } from "@/lib/format-number";
import { employeeStatusLabel } from "@/lib/hr-labels";
import { useI18n } from "@/i18n/context";
import { errorMessage } from "@/lib/prisma-errors";
import { useAutoAddForm } from "@/hooks/useAutoAddForm";
import PrinterLoader from "@/components/PrinterLoader";
import SearchInput from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import Pagination from "@/components/Pagination";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useConfirm, useToast } from "@/components/UIProvider";
import { FormFieldError } from "@/components/FormFieldError";
import { clearFieldError, contactFieldErrors, fieldErrorsFrom, type FieldErrors } from "@/lib/contact-field-errors";
import { isValidEmployeeCode, nextEmployeeCode, normalizeDigits } from "@/lib/hr-employee-code";
import { pickDefaultCompanyId } from "@/lib/default-company";
import { Plus, Eye, Pencil, Trash2, Users, UserCheck, Wallet, Briefcase } from "lucide-react";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import RowAction from "@/components/RowAction";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import DateField from "@/components/DateField";
import { egyptTodayISO } from "@/lib/datetime";

interface JobTitle { id: string; title: string; titleAr?: string | null; }
interface Shift { id: string; name: string; startTime: string; endTime: string; }
interface Company { id: string; name: string; }

interface Employee {
  id: string;
  code: string;
  fingerprintId?: string | null;
  fullName: string;
  fullNameAr?: string | null;
  nationalId?: string | null;
  phone?: string | null;
  email?: string | null;
  hireDate: string;
  employmentType: string;
  status: string;
  baseSalary: number;
  jobTitleId?: string | null;
  shiftId?: string | null;
  companyId: string;
  notes?: string | null;
  JobTitle?: JobTitle | null;
  Shift?: Shift | null;
}

function EmployeesContent() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [jobTitles, setJobTitles] = useState<JobTitle[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [fetchingEmployees, setFetchingEmployees] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const [showModal, setShowModal] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState("");
  // A refused field keeps its own line under the input until it is corrected.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [formData, setFormData] = useState({
    code: "",
    fingerprintId: "",
    fullName: "",
    fullNameAr: "",
    nationalId: "",
    phone: "",
    email: "",
    hireDate: egyptTodayISO(),
    employmentType: "FULL_TIME",
    status: "ACTIVE",
    baseSalary: "0",
    jobTitleId: "",
    shiftId: "",
    companyId: "",
    notes: "",
  });

  // Promise chains rather than `async`/`await`: the mount/filter effects call
  // these directly, avoiding synchronous `setState`-in-effect passes while
  // letting click/submit handlers toggle `fetchingEmployees`.
  //
  // Request sequencing: `reqRef` discards stale responses so rapid company
  // tab switches can never overwrite newer results.
  const reqRef = useRef(0);
  const fetchEmployees = useCallback((companyId: string) => {
    const reqId = ++reqRef.current;
    const employeesUrl = companyId
      ? `/api/hr/employees?companyId=${encodeURIComponent(companyId)}`
      : "/api/hr/employees?companyId=all";
    fetch(employeesUrl)
      .then(async (empRes) => {
        const empData = empRes.ok ? await empRes.json() : null;
        if (reqId !== reqRef.current) return;
        if (empRes.ok && Array.isArray(empData)) setEmployees(empData);
      })
      .catch((err: unknown) => {
        if (reqId !== reqRef.current) return;
        console.error("Error loading employees:", err);
        toastError(t("hr.employees.toastLoadFailed"));
      })
      .finally(() => {
        if (reqId === reqRef.current) {
          setLoading(false);
          setFetchingEmployees(false);
        }
      });
  }, [t, toastError]);

  const fetchLookups = useCallback(() => {
    Promise.all([fetch("/api/hr/job-titles"), fetch("/api/companies")])
      .then(async ([jtRes, compRes]) => {
        const [jtData, compData] = await Promise.all([
          jtRes.ok ? jtRes.json() : null,
          compRes.ok ? compRes.json() : null,
        ]);
        if (jtRes.ok && Array.isArray(jtData)) setJobTitles(jtData);
        if (compRes.ok && Array.isArray(compData)) setCompanies(compData);
      })
      .catch((err: unknown) => {
        console.error("Error loading employee lookups:", err);
      });
  }, []);

  const refreshAll = () => {
    setFetchingEmployees(true);
    fetchLookups();
    fetchEmployees(companyFilter);
  };

  useEffect(() => {
    fetchLookups();
  }, [fetchLookups]);

  useEffect(() => {
    fetchEmployees(companyFilter);
  }, [companyFilter, fetchEmployees]);

  const openAddModal = () => {
    setEditingEmployee(null);
    setFormError("");
    setFieldErrors({});
    const nextCode = nextEmployeeCode(employees.map((e) => e.code));
    setFormData({
      code: nextCode,
      fingerprintId: String(employees.length + 1),
      fullName: "",
      fullNameAr: "",
      nationalId: "",
      phone: "",
      email: "",
      hireDate: egyptTodayISO(),
      employmentType: "FULL_TIME",
      status: "ACTIVE",
      baseSalary: "0",
      jobTitleId: jobTitles[0]?.id || "",
      shiftId: "",
      companyId: pickDefaultCompanyId(companies, companyFilter),
      notes: "",
    });
    setShowModal(true);
  };

  // Opens the form when the page is entered with ?add=1.
  useAutoAddForm(openAddModal);

  const openEditModal = (emp: Employee) => {
    setEditingEmployee(emp);
    setFormError("");
    setFieldErrors({});
    setFormData({
      code: emp.code,
      fingerprintId: emp.fingerprintId || "",
      fullName: emp.fullName,
      fullNameAr: emp.fullNameAr || "",
      nationalId: emp.nationalId || "",
      phone: emp.phone || "",
      email: emp.email || "",
      hireDate: emp.hireDate ? new Date(emp.hireDate).toISOString().split("T")[0] : "",
      employmentType: emp.employmentType || "FULL_TIME",
      status: emp.status || "ACTIVE",
      baseSalary: String(emp.baseSalary || 0),
      jobTitleId: emp.jobTitleId || "",
      shiftId: emp.shiftId || "",
      companyId: emp.companyId || "",
      notes: emp.notes || "",
    });
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setFormError("");

    if (!formData.fullName || !formData.code || !formData.hireDate) {
      setFormError(t("hr.employees.validRequired"));
      return;
    }

    // Digits typed in Arabic-Indic form are converted; a code that is still not
    // EMP-NNN is refused here with the reason rather than saved in a second shape.
    const normalizedCode = normalizeDigits(formData.code.trim());
    if (!isValidEmployeeCode(normalizedCode)) {
      setFormError(t("hr.employees.codeInvalid"));
      return;
    }

    // The phone and email rules are answered here first, so the refusal lands
    // under the field instead of a toast over a dialog that looks saved.
    const contactErrors = contactFieldErrors({ phone: formData.phone, email: formData.email });
    if (Object.keys(contactErrors).length > 0) {
      setFieldErrors(contactErrors);
      setFormError("");
      return;
    }
    setFieldErrors({});

    startTransition(async () => {
      try {
        const payload = {
          ...formData,
          code: normalizedCode,
          baseSalary: parseFloat(formData.baseSalary) || 0,
        };

        const url = editingEmployee ? `/api/hr/employees/${editingEmployee.id}` : "/api/hr/employees";
        const method = editingEmployee ? "PUT" : "POST";

        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (!res.ok) {
          // The route names the field it refused; that refusal belongs under
          // the input, not in a toast that disappears.
          const named = fieldErrorsFrom(data);
          if (Object.keys(named).length > 0) {
            setFieldErrors(named);
            const first = Object.values(named)[0] ?? "";
            setFormError(first);
            if (first) toastError(first);
            return;
          }
          throw new Error(data.error || t("hr.employees.toastSaveError"));
        }

        {
          const savedName = data?.fullNameAr || data?.fullName || formData.fullNameAr || formData.fullName || "";
          toastSuccess(
            savedName
              ? t("ui.savedP1TheEmployeeP2", { p1: editingEmployee ? t("ui.edit") : "", p2: savedName })
              : editingEmployee
                ? t("hr.employees.toastUpdated")
                : t("hr.employees.toastAdded"),
          );
        }
        const movedCompanyId =
          editingEmployee && data.companyId && data.companyId !== editingEmployee.companyId
            ? data.companyId
            : undefined;
        setShowModal(false);
        const shouldSwitchTab = Boolean(
          movedCompanyId && companyFilter && companyFilter !== movedCompanyId,
        );
        setFetchingEmployees(true);
        if (shouldSwitchTab && movedCompanyId) {
          setPage(1);
          setCompanyFilter(movedCompanyId);
        } else {
          fetchEmployees(companyFilter);
        }
      } catch (err) {
        setFormError(errorMessage(err, t("hr.employees.toastUnexpected")));
      }
    });
  };

  // Deleting an employee is a guarded delete like the rest of the system: the
  // reason is required, kept in the audit log, and the dialog says what goes.
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDelete = (emp: Employee) => {
    setDeleteError(null);
    setDeleteTarget(emp);
  };

  const submitDelete = async (reason: string) => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/hr/employees/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(typeof data?.error === "string" && data.error ? data.error : t("hr.employees.toastDeleteFailed"));
        return;
      }
      toastSuccess(t("hr.employees.toastDeleted"));
      setDeleteTarget(null);
      setFetchingEmployees(true);
      fetchEmployees(companyFilter);
    } catch {
      setDeleteError(t("hr.employees.toastDeleteError"));
    } finally {
      setDeleteBusy(false);
    }
  };

  const companyNameMap = useMemo(
    () => new Map(companies.map((c) => [c.id, c.name])),
    [companies],
  );

  const availableJobTitles = useMemo(() => {
    const currentJobTitle = editingEmployee?.JobTitle;
    if (!currentJobTitle || jobTitles.some((j) => j.id === currentJobTitle.id)) {
      return jobTitles;
    }
    return [...jobTitles, currentJobTitle];
  }, [editingEmployee, jobTitles]);

  const filtered = employees.filter((emp) => {
    const matchesSearch =
      !search ||
      emp.fullName.toLowerCase().includes(search.toLowerCase()) ||
      (emp.fullNameAr && emp.fullNameAr.toLowerCase().includes(search.toLowerCase())) ||
      emp.code.toLowerCase().includes(search.toLowerCase()) ||
      (emp.phone && emp.phone.includes(search)) ||
      (emp.fingerprintId && emp.fingerprintId.includes(search));
    const matchesStatus = !statusFilter || emp.status === statusFilter;
    const matchesCompany = !companyFilter || emp.companyId === companyFilter;
    return matchesSearch && matchesStatus && matchesCompany;
  });

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const stats = useMemo(() => {
    // The salary figure has to be the one payroll actually accrues: active
    // employees only, inside the company on screen. Summing every row — the
    // terminated ones included, and every company — made the employees page and
    // the payroll sheet quote two different numbers for the same people (ت12).
    const scoped = filtered;
    const activeEmployees = scoped.filter((emp) => emp.status === "ACTIVE");
    const totalBaseSalary = activeEmployees.reduce((sum, e) => sum + (e.baseSalary || 0), 0);
    const jobTitlesCount = new Set(scoped.filter((e) => e.jobTitleId).map((e) => e.jobTitleId)).size;
    return {
      total: scoped.length,
      active: activeEmployees.length,
      totalBaseSalary,
      jobTitlesCount,
    };
  }, [filtered]);

  if (loading) return <PrinterLoader label={t("hr.employees.loading")} />;

  return (
    <div dir={dir} className="space-y-6">
      {/* Page Header */}
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${SECTION_THEME.payroll.surface} p-6 rounded-xl shadow-sm border ${SECTION_THEME.payroll.border}`}>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><SectionIcon section="payroll" size="sm" />
            {t("hr.employees.title")}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {t("hr.employees.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onRefresh={refreshAll} refreshing={loading || fetchingEmployees} />
          <TablePrintButton page="hrEmployees" title={"الموظفون"} filename="hr-employees" getRows={() => ({
              headers: [t("hr.employees.exportCode"), t("hr.employees.exportName"), t("hr.employees.exportFingerprint"), t("common.company"), t("hr.employees.exportJobTitle"), t("hr.employees.labelPhone"), t("hr.employees.labelNationalId"), t("hr.employees.exportBaseSalary"), t("hr.employees.exportStatus")],
              rows: filtered.map((e) => [
                e.code,
                e.fullNameAr || e.fullName,
                e.fingerprintId || "",
                companyNameMap.get(e.companyId) || "",
                e.JobTitle?.titleAr || e.JobTitle?.title || "",
                e.phone || "",
                e.nationalId || "",
                e.baseSalary == null ? "" : String(e.baseSalary),
                employeeStatusLabel(t, e.status),
              ]),
            })} />
          <ExportButton
            filename="employees_export"
            columnTypes={["text", "text", "text", "text", "text", "text", "text", "number", "text"]}
            getExport={() => ({
              headers: [t("hr.employees.exportCode"), t("hr.employees.exportName"), t("hr.employees.exportFingerprint"), t("common.company"), t("hr.employees.exportJobTitle"), t("hr.employees.labelPhone"), t("hr.employees.labelNationalId"), t("hr.employees.exportBaseSalary"), t("hr.employees.exportStatus")],
              rows: filtered.map((e) => [
                e.code,
                e.fullNameAr || e.fullName,
                e.fingerprintId || "",
                companyNameMap.get(e.companyId) || "",
                e.JobTitle?.titleAr || e.JobTitle?.title || "",
                e.phone || "",
                e.nationalId || "",
                e.baseSalary == null ? "" : String(e.baseSalary),
                employeeStatusLabel(t, e.status),
              ]),
            })}
          />
          <button
            onClick={openAddModal}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
          >
            <Plus size={18} className="shrink-0" />
            {t("hr.employees.addButton")}
          </button>
        </div>
      </div>

      <StatsCards
        section="payroll"
        columns={4}
        stats={[
          { label: t("hr.employees.statTotal"), value: formatNumberByLocale(stats.total, locale), icon: <Users size={18} />, tone: "sky" },
          { label: t("hr.employees.statActive"), value: formatNumberByLocale(stats.active, locale), icon: <UserCheck size={18} />, tone: "green" },
          { label: t("hr.employees.statBaseTotal"), value: `${formatNumberByLocale(stats.totalBaseSalary, locale)} ${t("hr.currency")}`, icon: <Wallet size={18} />, tone: "emerald" },
          { label: t("hr.employees.statJobTitlesUsed"), value: formatNumberByLocale(stats.jobTitlesCount, locale), icon: <Briefcase size={18} />, tone: "purple" },
        ]}
      />

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => {
          if (v === companyFilter) return;
          setFetchingEmployees(true);
          setCompanyFilter(v);
          setPage(1);
        }}
        loading={loading}
      />

      {/* Search & Filters */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <SearchInput
          value={search}
          onChange={(v) => { setSearch(v); setPage(1); }}
          placeholder={t("hr.employees.searchPlaceholder")}
        />
        <FilterSelect
          value={statusFilter}
          onChange={(v) => { setStatusFilter(v); setPage(1); }}
          allLabel={t("hr.employees.allStatuses")}
          options={[
            { label: t("hr.employees.statusActive"), value: "ACTIVE" },
            { label: t("hr.employees.statusOnLeave"), value: "ON_LEAVE" },
            { label: t("hr.employees.statusSuspended"), value: "SUSPENDED" },
            { label: t("hr.employees.statusTerminated"), value: "TERMINATED" },
          ]}
        />
      </div>

      {/* Employees Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
              <tr>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thCodeFp")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thName")}</th>
                <th className="p-3 font-semibold text-start">{locale === "ar" ? "الشركة" : "Company"}</th>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thJobTitle")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thPhoneNid")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thBaseSalary")}</th>
                <th className="p-3 font-semibold text-start">{t("hr.employees.thStatus")}</th>
                <th className="p-3 font-semibold text-center">{t("hr.employees.thActions")}</th>
              </tr>
            </thead>
            <tbody className={`divide-y divide-gray-100 transition-opacity ${fetchingEmployees ? "opacity-60" : ""}`}>
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-gray-400">
                    {fetchingEmployees ? t("common.loading") : t("common.noData")}
                  </td>
                </tr>
              ) : (
                paginated.map((emp) => (
                  <tr key={emp.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-3">
                      <div className="font-bold text-gray-900"><span dir="ltr">{emp.code}</span></div>
                      {emp.fingerprintId && (
                        <div className="text-xs text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded inline-block mt-0.5 whitespace-nowrap">
                          {t("hr.employees.fingerprintBadgePrefix")}<span dir="ltr">{emp.fingerprintId}</span>
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-gray-900">{emp.fullName}</div>
                      {emp.fullNameAr && <div className="text-xs text-gray-500">{emp.fullNameAr}</div>}
                    </td>
                    <td className="p-3">
                      <div className="text-gray-900 font-medium">
                        {companyNameMap.get(emp.companyId) || "-"}
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="text-gray-900 font-medium">{emp.JobTitle?.titleAr || emp.JobTitle?.title || t("hr.employees.noTitle")}</div>
                    </td>
                    <td className="p-3">
                      <div className="text-gray-900"><span dir="ltr">{emp.phone || "-"}</span></div>
                      <div className="text-xs text-gray-400"><span dir="ltr">{emp.nationalId || "-"}</span></div>
                    </td>
                    <td className="p-3 font-semibold text-emerald-700">
                      {formatNumberByLocale(emp.baseSalary || 0, locale)} {t("hr.currency")}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
                          emp.status === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-800"
                            : emp.status === "ON_LEAVE"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {employeeStatusLabel(t, emp.status)}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <RowAction label={t("hr.employees.actionView")} icon={<Eye size={18} />} onClick={() => setSelectedEmployee(emp)} tone="primary" />
                        <RowAction label={t("hr.employees.actionEdit")} icon={<Pencil size={18} />} onClick={() => openEditModal(emp)} tone="warning" />
                        <RowAction label={t("hr.employees.actionDelete")} icon={<Trash2 size={18} />} onClick={() => handleDelete(emp)} tone="danger" />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="p-4 border-t border-gray-100">
            <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} />
          </div>
        )}
      </div>

      {/* Modal Add / Edit Employee */}
      {showModal && (
        <FormModal
          open={showModal}
          onClose={() => setShowModal(false)}
          title={editingEmployee ? t("hr.employees.editTitle") : t("hr.employees.addTitle")}
          xl
        >
          <form noValidate onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm font-medium">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="labelCode" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelCode")}</label>
                <input id="labelCode"
                  type="text"
                  required
                  value={formData.code}
                  onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelFingerprint" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelFingerprint")}</label>
                <input id="labelFingerprint"
                  type="text"
                  value={formData.fingerprintId}
                  onChange={(e) => setFormData({ ...formData, fingerprintId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                  placeholder={t("hr.employees.fingerprintPlaceholder")}
                />
              </div>

              <div>
                <label htmlFor="labelCompany" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelCompany")}</label>
                <select id="labelCompany"
                  value={formData.companyId}
                  onChange={(e) => setFormData({ ...formData, companyId: e.target.value })}
                  required
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">{t("hr.employees.selectCompany")}</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="labelFullName" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelFullName")}</label>
                <input id="labelFullName"
                  type="text"
                  required
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelFullNameAr" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelFullNameAr")}</label>
                <input id="labelFullNameAr"
                  type="text"
                  value={formData.fullNameAr}
                  onChange={(e) => setFormData({ ...formData, fullNameAr: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelNationalId" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelNationalId")}</label>
                <input id="labelNationalId"
                  type="text"
                  value={formData.nationalId}
                  onChange={(e) => setFormData({ ...formData, nationalId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelPhone" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelPhone")}</label>
                <input id="labelPhone"
                  type="text"
                  value={formData.phone}
                  onChange={(e) => {
                    setFormData({ ...formData, phone: e.target.value });
                    setFieldErrors((prev) => clearFieldError(prev, "phone"));
                  }}
                  aria-invalid={Boolean(fieldErrors.phone)}
                  aria-describedby={fieldErrors.phone ? "employee-phone-error" : undefined}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
                <FormFieldError id="employee-phone-error" message={fieldErrors.phone} />
              </div>

              <div>
                <label htmlFor="labelEmail" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelEmail")}</label>
                <input id="labelEmail"
                  type="email"
                  value={formData.email}
                  onChange={(e) => {
                    setFormData({ ...formData, email: e.target.value });
                    setFieldErrors((prev) => clearFieldError(prev, "email"));
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "employee-email-error" : undefined}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
                <FormFieldError id="employee-email-error" message={fieldErrors.email} />
              </div>

              <div>
                <label htmlFor="labelHireDate" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelHireDate")}</label>
                <DateField id="labelHireDate"
                  required
                  value={formData.hireDate}
                  onChange={(iso) => setFormData({ ...formData, hireDate: iso })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelJobTitle" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelJobTitle")}</label>
                <select id="labelJobTitle"
                  value={formData.jobTitleId}
                  onChange={(e) => setFormData({ ...formData, jobTitleId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">{t("hr.employees.noTitle")}</option>
                  {availableJobTitles.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.titleAr || j.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="labelBaseSalary" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelBaseSalary")}</label>
                <input id="labelBaseSalary"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={formData.baseSalary}
                  onChange={(e) => setFormData({ ...formData, baseSalary: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-bold text-emerald-700 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="labelEmploymentType" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelEmploymentType")}</label>
                <select id="labelEmploymentType"
                  value={formData.employmentType}
                  onChange={(e) => setFormData({ ...formData, employmentType: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                >
                  <option value="FULL_TIME">{t("hr.employees.empFullTime")}</option>
                  <option value="PART_TIME">{t("hr.employees.empPartTime")}</option>
                  <option value="CONTRACT">{t("hr.employees.empContract")}</option>
                  <option value="TRAINEE">{t("hr.employees.empTrainee")}</option>
                </select>
              </div>

              <div>
                <label htmlFor="labelWorkStatus" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelWorkStatus")}</label>
                <select id="labelWorkStatus"
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ACTIVE">{t("hr.employees.statusActiveForm")}</option>
                  <option value="ON_LEAVE">{t("hr.employees.statusOnLeaveForm")}</option>
                  <option value="SUSPENDED">{t("hr.employees.statusSuspendedForm")}</option>
                  <option value="TERMINATED">{t("hr.employees.statusTerminatedForm")}</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="labelNotes" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.employees.labelNotes")}</label>
              <textarea id="labelNotes"
                rows={2}
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={isPending} label={editingEmployee ? t("hr.employees.saveUpdate") : t("hr.employees.saveAdd")} />
            </div>
          </form>
        </FormModal>
      )}

      {/* Modal View Employee Details */}
      {selectedEmployee && (
        <FormModal
          open={!!selectedEmployee}
          onClose={() => setSelectedEmployee(null)}
          title={`${t("hr.employees.detailTitlePrefix")}${selectedEmployee.fullName}`}
          wide
        >
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-4 bg-gray-50 p-4 rounded-xl border border-gray-200">
              <div>
                <span className="text-xs text-gray-500 block">{t("hr.employees.detailCode")}</span>
                <span className="font-bold text-gray-900"><span dir="ltr">{selectedEmployee.code}</span></span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">{t("hr.employees.detailFingerprint")}</span>
                <span className="font-bold text-blue-600"><span dir="ltr">{selectedEmployee.fingerprintId || t("hr.employees.detailUnknown")}</span></span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">{t("hr.employees.detailJobTitle")}</span>
                <span className="font-bold text-gray-900">{selectedEmployee.JobTitle?.titleAr || selectedEmployee.JobTitle?.title || "-"}</span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">{t("hr.employees.detailHireDate")}</span>
                <span className="font-bold text-gray-900">{new Date(selectedEmployee.hireDate).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB")}</span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">{t("hr.employees.detailBaseSalary")}</span>
                <span className="font-bold text-emerald-700">{formatNumberByLocale(selectedEmployee.baseSalary, locale)} {t("hr.currency")}</span>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="font-bold text-gray-900 text-xs">{t("hr.employees.detailContact")}</h4>
              <p className="text-gray-700"><strong>{t("hr.employees.detailPhone")}</strong> <span dir="ltr">{selectedEmployee.phone || t("hr.employees.detailNotRegistered")}</span></p>
              <p className="text-gray-700"><strong>{t("hr.employees.detailEmail")}</strong> <span dir="ltr">{selectedEmployee.email || t("hr.employees.detailNotRegistered")}</span></p>
              <p className="text-gray-700"><strong>{t("hr.employees.detailNationalId")}</strong> <span dir="ltr">{selectedEmployee.nationalId || t("hr.employees.detailNotRegistered")}</span></p>
            </div>

            {selectedEmployee.notes && (
              <div className="p-3 bg-amber-50 rounded-lg text-xs text-amber-900 border border-amber-200">
                <strong>{t("hr.employees.detailNotes")}</strong> {selectedEmployee.notes}
              </div>
            )}
          </div>
        </FormModal>
      )}

      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("hr.employees.deleteTitle")}
        subject={deleteTarget ? `${deleteTarget.fullNameAr || deleteTarget.fullName} (${deleteTarget.code})` : undefined}
        consequences={[
          t("ui.theEmployeeWillBeRemoved"),
          t("ui.anyRecordsLinkedToThem"),
        ]}
        confirmLabel={t("common.delete")}
        busyLabel={t("common.saving")}
        placeholder={t("ui.exampleTheEmployeeWasRecorded")}
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(reason) => void submitDelete(reason)}
      />
    </div>
  );
}

export default function EmployeesPage() {
  const { t } = useI18n();
  return (
    <Suspense fallback={<PrinterLoader label={t("hr.employees.loading")} />}>
      <EmployeesContent />
    </Suspense>
  );
}
