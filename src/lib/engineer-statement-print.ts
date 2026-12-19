import type { EngineerStatement, EngineerStatementRowType } from "@/lib/engineer-statement";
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

/** The row's kind in the reader's language. A stored reference and a name are
 *  printed exactly as stored; only the label changes. */
function rowTypeLabel(type: EngineerStatementRowType, lang: PrintLang): string {
  const key = {
    SALE: "engineerStatement.invoice",
    SETTLEMENT: "engineerStatement.settlementIn",
    SERVICE_REQUEST: "engineerStatement.serviceRequest",
    VISIT: "engineerStatement.visit",
    SALARY: "engineerStatement.salary",
  }[type];
  return printText(lang, key);
}

/**
 * The engineer statement, on the shared print layout.
 *
 * This page is opened from a link the company sent the engineer, so the person
 * reading it is the engineer: the header names them, and the figures are the
 * ones the statement computed. The engineer record carries no company, so no
 * company block is printed rather than one invented here.
 */
export function buildEngineerStatementPrintHtml(
  statement: EngineerStatement,
  locale: string,
): string {
  const lang: PrintLang = locale === "en" ? "en" : "ar";
  const labels = printLabels(lang);
  const label = (key: string) => printText(lang, key);

  const columns: PrintColumn[] = [
    { label: label("print.colIndex"), align: "center", width: "8mm", nowrap: true },
    { label: label("print.colDate"), align: "start", width: "20mm", nowrap: true },
    { label: label("print.colDocType"), align: "start", width: "30mm" },
    { label: label("print.colDocNumber"), align: "start", width: "29mm", nowrap: true },
    { label: label("print.colDetails"), align: "start" },
    { label: `${label("engineerStatement.amount")} (${labels.egp})`, align: "end", width: "22mm" },
    { label: `${label("engineerStatement.balance")} (${labels.egp})`, align: "end", width: "26mm" },
  ];

  const rows: PrintCell[][] = statement.rows.map((row, index) => [
    { text: printInteger(index + 1, lang), align: "center", muted: true },
    { text: printDate(row.date, lang), align: "start" },
    { text: rowTypeLabel(row.type, lang), align: "start" },
    { text: row.ref || "—", align: "start" },
    { text: row.description || "", align: "start" },
    { text: row.amount !== 0 ? printNumber(row.amount, lang) : "—", align: "end" },
    { text: printNumber(row.balance, lang), align: "end", strong: true },
  ]);

  const totalAmount = statement.rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const totals: PrintCell[] = [
    { text: labels.total, align: "start", strong: true, span: 5 },
    { text: printNumber(totalAmount, lang), align: "end", strong: true },
    { text: printNumber(statement.closingBalance, lang), align: "end", strong: true },
  ];

  const meta: PrintMetaField[] = [{ label: label("print.issuedOn"), value: printDate(statement.generatedAt, lang) }];
  if (statement.phone) meta.push({ label: label("ui.phone"), value: statement.phone });
  meta.push({ label: label("print.sumCount"), value: printInteger(rows.length, lang) });

  const summary: PrintSummaryField[] = [
    { label: label("engineerStatement.totalSales"), value: printMoney(statement.summary.totalSales, lang) },
    { label: label("engineerStatement.totalCollections"), value: printMoney(statement.summary.totalCollections, lang) },
    { label: label("engineerStatement.totalCommission"), value: printMoney(statement.summary.totalCommission, lang) },
    { label: label("engineerStatement.totalSalaryPaid"), value: printMoney(statement.summary.totalSalaryPaid, lang) },
    { label: label("engineerStatement.netBalance"), value: printMoney(statement.closingBalance, lang), emphasis: true },
  ];

  return renderPrintDocument({
    lang,
    company: statement.company ?? null,
    title: label("print.engineerStatementTitle"),
    subtitle: statement.engineerName,
    meta,
    summary,
    columns,
    rows,
    totals,
    emptyText: label("engineerStatement.noTransactions"),
    signatures: [labels.preparedBy, labels.reviewedBy, labels.approvedBy],
    footerNote: label("print.issuedFrom"),
  });
}
