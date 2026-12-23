import { payrollStatusLabel } from "@/lib/payroll-status";
import {
  printDate,
  printInteger,
  printLabels,
  printNumber,
  printPeriod,
  printText,
  renderPrintDocuments,
  type PrintCell,
  type PrintColumn,
  type PrintDocumentInput,
  type PrintLang,
} from "@/lib/print-layout";

export interface PayrollPeriod {
  id: string;
  month: number;
  year: number;
  status: string;
}

export interface PayrollCompanyRef {
  id: string;
  name: string;
  nameAr: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  tradeRegister?: string | null;
}

/** GET /api/hr/payroll/[id] -> `include: { Period: true, Company, Items: { include: { Employee } } }` */
export interface PayrollRunDetail {
  id: string;
  companyId: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  Period: PayrollPeriod;
  Company?: PayrollCompanyRef | null;
  Items: PayrollItem[];
}

export interface HREmployeeRef {
  id: string;
  code: string;
  fullName: string;
  fullNameAr: string | null;
  baseSalary: number;
}

export interface PayrollItem {
  id: string;
  employeeId: string;
  basicSalary: number;
  allowancesAmount: number;
  overtimeAmount: number;
  absenceAmount: number;
  lateAmount: number;
  loansAmount: number;
  advancesAmount: number;
  bonusesAmount: number;
  penaltiesAmount: number;
  taxAmount: number;
  employeeInsuranceAmount: number;
  netSalary: number;
  advanceScheduledNextMonth?: number;
  deferredAdvanceAmount?: number;
  scheduledAdvancesAmount?: number;
  remainingAdvanceLoanBalance?: number;
  Employee: HREmployeeRef;
}

/** GET /api/hr/advances -> Employee includes Department, JobTitle, PayrollItem, TreasuryTransactions. */

/**
 * The payroll sheet, on the shared print layout.
 *
 * One document per run, all of them in one file: a company's sheet is a
 * document a manager signs, so two companies never share a page or a header.
 * The company block comes from the run's own company record.
 */
export function buildPayrollPrintHtml(runs: PayrollRunDetail[], locale: string): string {
  const lang: PrintLang = locale === "en" ? "en" : "ar";
  const labels = printLabels(lang);
  const label = (key: string) => printText(lang, key);

  const columns: PrintColumn[] = [
    { label: label("print.colIndex"), align: "center", width: "12mm", nowrap: true },
    { label: label("print.colEmployee"), align: "start", width: "46mm" },
    // The code used to be appended to the name in the same cell, and on a
    // landscape sheet it broke onto a second line inside the column. It has its
    // own narrow, non-wrapping column now (B9).
    { label: lang === "ar" ? "الكود" : "Code", align: "center", width: "16mm", nowrap: true },
    { label: label("print.colBasic"), align: "end" },
    { label: label("print.colAllowances"), align: "end" },
    { label: label("print.colOvertime"), align: "end" },
    { label: label("print.colBonuses"), align: "end" },
    { label: label("print.colAbsenceLate"), align: "end" },
    { label: label("print.colPenalties"), align: "end" },
    { label: label("print.colAdvances"), align: "end" },
    { label: label("print.colScheduledNextMonth"), align: "end" },
    { label: label("print.colInsurance"), align: "end" },
    { label: label("print.colTax"), align: "end" },
    { label: label("print.colNet"), align: "end" },
    { label: label("print.colRemainingAdvances"), align: "end" },
  ];

  const documents: PrintDocumentInput[] = runs.map((run) => {
    const items = Array.isArray(run.Items) ? run.Items : [];
    const sum = (pick: (item: PayrollItem) => number) => items.reduce((total, item) => total + (Number(pick(item)) || 0), 0);
    const absenceLate = (item: PayrollItem) => Number(item.absenceAmount || 0) + Number(item.lateAmount || 0);
    const advLoans = (item: PayrollItem) => Number(item.advancesAmount || 0) + Number(item.loansAmount || 0);
    const nextMonth = (item: PayrollItem) =>
      Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);

    const rows: PrintCell[][] = items.map((item, index) => [
      { text: printInteger(index + 1, lang), align: "center", muted: true },
      {
        text: item.Employee?.fullNameAr || item.Employee?.fullName || "-",
        align: "start",
        strong: true,
      },
      { text: item.Employee?.code || "—", align: "center" },
      { text: printNumber(item.basicSalary, lang), align: "end" },
      { text: printNumber(item.allowancesAmount, lang), align: "end" },
      { text: printNumber(item.overtimeAmount, lang), align: "end" },
      { text: printNumber(item.bonusesAmount, lang), align: "end" },
      { text: printNumber(absenceLate(item), lang), align: "end" },
      { text: printNumber(item.penaltiesAmount, lang), align: "end" },
      { text: printNumber(advLoans(item), lang), align: "end" },
      { text: printNumber(nextMonth(item), lang), align: "end" },
      { text: printNumber(item.employeeInsuranceAmount, lang), align: "end" },
      { text: printNumber(item.taxAmount, lang), align: "end" },
      { text: printNumber(item.netSalary, lang), align: "end", strong: true },
      { text: printNumber(item.remainingAdvanceLoanBalance, lang), align: "end" },
    ]);

    const totals: PrintCell[] = [
      { text: labels.total, align: "start", strong: true, span: 3 },
      { text: printNumber(sum((i) => i.basicSalary), lang), align: "end" },
      { text: printNumber(sum((i) => i.allowancesAmount), lang), align: "end" },
      { text: printNumber(sum((i) => i.overtimeAmount), lang), align: "end" },
      { text: printNumber(sum((i) => i.bonusesAmount), lang), align: "end" },
      { text: printNumber(sum(absenceLate), lang), align: "end" },
      { text: printNumber(sum((i) => i.penaltiesAmount), lang), align: "end" },
      { text: printNumber(sum(advLoans), lang), align: "end" },
      { text: printNumber(sum(nextMonth), lang), align: "end" },
      { text: printNumber(sum((i) => i.employeeInsuranceAmount), lang), align: "end" },
      { text: printNumber(sum((i) => i.taxAmount), lang), align: "end" },
      { text: printNumber(sum((i) => i.netSalary), lang), align: "end" },
      { text: printNumber(sum((i) => Number(i.remainingAdvanceLoanBalance || 0)), lang), align: "end" },
    ];

    return {
      lang,
      landscape: true,
      company: run.Company ?? null,
      title: label("print.payrollStatement"),
      meta: [
        { label: label("print.period"), value: printPeriod(run.Period?.month, run.Period?.year, lang) },
        { label: label("print.runStatusLabel"), value: payrollStatusLabel((key) => printText(lang, key), run.status) },
        { label: label("print.employeeCountLabel"), value: printInteger(items.length, lang) },
        { label: label("print.issuedOn"), value: printDate(new Date(), lang) },
      ],
      columns,
      rows,
      totals,
      emptyText: label("print.noEmployees"),
      signatures: [labels.preparedBy, labels.reviewedBy, labels.approvedBy],
      footerNote: label("print.issuedFrom"),
    };
  });

  return renderPrintDocuments(documents);
}
