"use client";

import { useRef, useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { useI18n } from "@/i18n/context";
import { buildTemplateCsv, downloadFile } from "@/lib/csv";
import { getColumns, type EntityKey, type ImportError } from "@/lib/import-schemas";
import { exportRowsToXlsx } from "@/lib/xlsx";
import FormModal from "@/components/FormModal";

interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  entity: EntityKey;
  title: string;
  onImported: () => void;
}

interface ImportConflict {
  row: number;
  name: string;
  phone: string;
  match: "phone" | "name";
  existingId: string;
  existingName: string;
  existingPhone: string | null;
  existingBalance: number;
  openingBalance: number;
}

interface ImportResponse {
  created: number;
  updated?: number;
  skipped?: number;
  errors: ImportError[];
  /** Columns the schema did not recognise: reported, but they do not block the import. */
  warnings?: ImportError[];
  total?: number;
  ready?: number;
  rejected?: number;
  preview?: boolean;
  /** Rows that carry an opening balance, and what they add up to. */
  withOpeningBalance?: number;
  openingTotal?: number;
  /** The part of the file's money that sits on customers who already exist. */
  conflictOpeningTotal?: number;
  /** Rows the file repeats from the database: the import asks what to do. */
  conflicts?: ImportConflict[];
  /** Balances the file carried for a customer whose card already had money. */
  moneyKept?: string[];
  error?: string;
  code?: string;
}

const PREVIEW_LIMIT = 20;

export default function ImportDialog({ open, onClose, entity, title, onImported }: ImportDialogProps) {
  const { t, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ImportResponse | null>(null);
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failureMessage, setFailureMessage] = useState("");
  /**
   * What to do with each row that repeats a customer who already exists. The
   * import never decides this on its own: a second account for the same person
   * splits his debt, and overwriting the balance of a live account is worse.
   */
  const [resolutions, setResolutions] = useState<Record<number, "update" | "skip">>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const columns = getColumns(entity);
  const fileInputId = `import-file-${entity}`;

  /** Errors carry the stored field key; show the label the template writes instead. */
  const fieldLabel = (field?: string) => {
    if (!field) return "";
    const column = columns.find(
      (c) => c.key === field || c.labelAr === field || c.labelEn === field
    );
    return column ? (locale === "en" ? column.labelEn : column.labelAr) : field;
  };

  const downloadTemplate = () => {
    // The template has to be the file the page exports, so it carries the same
    // labels: English keys here meant a template the importer had to guess at.
    const headers = columns.map((c) => (locale === "en" ? c.labelEn : c.labelAr));
    const sampleRows = [columns.map((c) => c.sample)];
    downloadFile(`${entity}-template.csv`, buildTemplateCsv(headers, sampleRows), "text/csv;charset=utf-8;");
  };

  const pickFile = (f: File | null) => {
    setFile(f);
    setResult(null);
    setResolutions({});
    setChecked(false);
    setFailed(false);
    setFailureMessage("");
  };

  const isWorkbook = (f: File) => /\.xlsx$/i.test(f.name);

  const readPayload = async (f: File): Promise<{ csv?: string; xlsx?: string }> => {
    if (isWorkbook(f)) {
      const buffer = new Uint8Array(await f.arrayBuffer());
      let binary = "";
      for (const byte of buffer) binary += String.fromCharCode(byte);
      return { xlsx: btoa(binary) };
    }
    const text = await f.text();
    return { csv: text };
  };

  const send = async (mode: "preview" | "commit") => {
    if (!file || submitting) return;
    setSubmitting(true);
    setFailed(false);
    setFailureMessage("");
    try {
      const payload = await readPayload(file);
      const res = await fetch(`/api/${entity}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, mode, ...(mode === "commit" ? { resolutions } : {}) }),
      });
      const data: ImportResponse = await res.json();
      if (!res.ok) {
        setFailed(true);
        setFailureMessage(data.error || "");
        return;
      }
      setResult(data);
      setChecked(true);
      if (mode === "commit" && (data.created ?? 0) > 0 && (data.errors?.length ?? 0) === 0) {
        onImported();
        setFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  /** The same rows the preview lists, as a workbook the client can fix and re-upload. */
  const downloadErrors = () => {
    if (!result?.errors?.length) return;
    exportRowsToXlsx(
      `${entity}-import-errors-${new Date().toISOString().slice(0, 10)}`,
      [t("common.rowWord"), t("common.column"), t("common.importErrorReason")],
      result.errors.map((err) => [String(err.row), fieldLabel(err.field), err.message]),
      { columnTypes: ["number", "text", "text"], sheetName: t("common.importErrorsSheet") },
    );
  };

  const errorRows = result?.errors ?? [];
  const conflicts = result?.conflicts ?? [];
  const unresolvedConflicts = conflicts.filter((conflict) => !resolutions[conflict.row]);
  const canCommit = checked && (result?.ready ?? 0) > 0 && unresolvedConflicts.length === 0;

  return (
    <FormModal open={open} onClose={onClose} title={title} wide>
      <div dir={locale === "ar" ? "rtl" : "ltr"}>
        <p className="text-sm text-gray-600 mb-3">{t("common.importInstructions")}</p>

        <button
          onClick={downloadTemplate}
          className="mb-4 border border-blue-600 text-blue-700 hover:bg-blue-50 px-3 py-2 rounded-lg text-sm font-medium"
        >
          {t("common.downloadTemplate")}
        </button>

        <table className="w-full text-xs border border-gray-200 mb-4">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-2 py-1.5 text-start">{t("common.column")}</th>
              <th className="px-2 py-1.5 text-center">{t("common.required")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {columns.map((c) => (
              <tr key={c.key}>
                {/* The label is the header the template writes, so the list and
                    the file the user downloads name the same column. */}
                <td className="px-2 py-1.5">
                  <span className="font-medium">{locale === "en" ? c.labelEn : c.labelAr}</span>{" "}
                  <span className="text-gray-400 font-mono text-[10px]" dir="ltr">
                    ({c.key})
                  </span>
                </td>
                <td className="px-2 py-1.5 text-center">{c.required ? "✓" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* The native input prints the browser's own "Choose File / No file
            chosen" text, which is English chrome and cannot be relabelled. The
            input stays in the DOM for the picker and its ref, and the visible
            label and file name are ours, so both read Arabic. */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label
            htmlFor={fileInputId}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer hover:bg-gray-50"
          >
            {t("common.importChooseFile")}
          </label>
          <span className="text-sm text-gray-600 break-all">
            {file ? file.name : t("common.importNoFileChosen")}
          </span>
          <input
            id={fileInputId}
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv,.txt,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            className="sr-only"
          />
        </div>

        <div className="mt-4 flex flex-wrap gap-2 justify-start">
          <button
            onClick={() => void send("preview")}
            disabled={!file || submitting}
            className="border border-blue-600 text-blue-700 px-4 py-2 rounded-lg hover:bg-blue-50 disabled:opacity-50"
          >
            {submitting && !checked ? t("common.loading") : t("common.importPreview")}
          </button>
          <button
            onClick={() => void send("commit")}
            disabled={!canCommit || submitting}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting && checked ? t("common.loading") : t("common.importSubmit")}
          </button>
          <button onClick={onClose} className="border border-gray-300 px-4 py-2 rounded-lg hover:bg-gray-50">
            {t("common.close")}
          </button>
        </div>

        {failed && (
          <div className="mt-4 bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-sm">
            {failureMessage || t("common.importErrorGeneric")}
          </div>
        )}

        {result && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-lg border border-gray-200 p-2 text-center">
                <div className="text-gray-500 text-xs">{t("common.importRowsRead")}</div>
                <div className="font-bold">{result.total ?? 0}</div>
              </div>
              <div className="rounded-lg border border-green-200 bg-green-50 p-2 text-center">
                <div className="text-gray-500 text-xs">{t("common.importRowsReady")}</div>
                <div className="font-bold text-green-800">{result.ready ?? 0}</div>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-center">
                <div className="text-gray-500 text-xs">{t("common.importRowsRejected")}</div>
                <div className="font-bold text-red-800">{result.rejected ?? 0}</div>
              </div>
            </div>

            {typeof result.withOpeningBalance === "number" && (
              <div
                className={`rounded-lg border p-3 text-sm ${
                  (result.withOpeningBalance ?? 0) > 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {locale === "ar"
                  ? `${result.total ?? 0} صف · منهم ${result.withOpeningBalance ?? 0} برصيد افتتاحي · إجمالي ${formatNumberAr((result.openingTotal ?? 0))} ج.م.`
                  : `${result.total ?? 0} rows · ${result.withOpeningBalance ?? 0} with an opening balance · total ${formatNumberAr((result.openingTotal ?? 0))} EGP.`}
                {(result.conflictOpeningTotal ?? 0) !== 0 && (
                  <span className="block mt-1 text-xs">
                    {locale === "ar"
                      ? `منهم ${formatNumberAr((result.conflictOpeningTotal ?? 0))} ج.م. على عملاء موجودين بالفعل — بتتحدد بالقرار اللي تحت (تحديث/تجاهل)، ومش هتتسجل غير بعد ما تختار.`
                      : `${formatNumberAr((result.conflictOpeningTotal ?? 0))} EGP of it belongs to customers that already exist: it lands only after you choose update or skip below.`}
                  </span>
                )}
                {(result.withOpeningBalance ?? 0) === 0 && (
                  <span className="block mt-1 text-xs">
                    {locale === "ar"
                      ? "الملف مفيهوش أي رصيد افتتاحي — الصفوف هتتضاف بأرصدة صفر، وتقدر تسجل الأرصدة من شاشة الأرصدة الافتتاحية."
                      : "The file carries no opening balance: the rows land with zero balances, and you can post them from the opening-balances screen."}
                  </span>
                )}
              </div>
            )}

            {conflicts.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                <p className="font-semibold mb-1">
                  {locale === "ar"
                    ? `${conflicts.length} صف لعميل موجود بالفعل في النظام — اختار لكل واحد: تحديث بياناته، أو تجاهل الصف.`
                    : `${conflicts.length} row(s) repeat a customer that already exists — choose update or skip for each.`}
                </p>
                <p className="text-xs mb-2">
                  {locale === "ar"
                    ? "الاستيراد مش بيعمل عميل تاني بنفس الرقم: تحديث = بيانات الصف تحل مكان بيانات العميل، ورصيده الحالي مايتغيّرش لو عنده رصيد."
                    : "The import never creates a second customer with the same phone: update replaces his details, and his current balance stays as it is."}
                </p>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-start">
                      <th className="px-1 py-1 text-start">{t("common.rowWord")}</th>
                      <th className="px-1 py-1 text-start">{locale === "ar" ? "في الملف" : "In the file"}</th>
                      <th className="px-1 py-1 text-start">{locale === "ar" ? "الموجود" : "Existing"}</th>
                      <th className="px-1 py-1 text-start">{locale === "ar" ? "سبب التطابق" : "Matched by"}</th>
                      <th className="px-1 py-1 text-start">{locale === "ar" ? "رصيده الحالي" : "His balance"}</th>
                      <th className="px-1 py-1 text-start">{locale === "ar" ? "القرار" : "Decision"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflicts.map((conflict) => (
                      <tr key={conflict.row} className="border-t border-amber-200">
                        <td className="px-1 py-1">{conflict.row}</td>
                        <td className="px-1 py-1">
                          {conflict.name}
                          {conflict.phone ? <span className="block text-[10px] text-amber-800" dir="ltr">{conflict.phone}</span> : null}
                        </td>
                        <td className="px-1 py-1">
                          {conflict.existingName}
                          {conflict.existingPhone ? <span className="block text-[10px] text-amber-800" dir="ltr">{conflict.existingPhone}</span> : null}
                        </td>
                        <td className="px-1 py-1">
                          {conflict.match === "phone"
                            ? (locale === "ar" ? "نفس رقم التليفون" : "Same phone")
                            : (locale === "ar" ? "نفس الاسم" : "Same name")}
                        </td>
                        <td className="px-1 py-1">{formatNumberAr(conflict.existingBalance)}</td>
                        <td className="px-1 py-1">
                          <label className="me-2 inline-flex items-center gap-1">
                            <input
                              type="radio"
                              name={`conflict-${conflict.row}`}
                              checked={resolutions[conflict.row] === "update"}
                              onChange={() => setResolutions((current) => ({ ...current, [conflict.row]: "update" }))}
                            />
                            {locale === "ar" ? "تحديث" : "Update"}
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <input
                              type="radio"
                              name={`conflict-${conflict.row}`}
                              checked={resolutions[conflict.row] === "skip"}
                              onChange={() => setResolutions((current) => ({ ...current, [conflict.row]: "skip" }))}
                            />
                            {locale === "ar" ? "تجاهل" : "Skip"}
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(result.moneyKept?.length ?? 0) > 0 && (
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                <p className="font-semibold mb-1">{locale === "ar" ? "أرصدة محفوظة زي ما هي:" : "Balances left untouched:"}</p>
                <ul className="space-y-0.5">
                  {(result.moneyKept ?? []).map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              </div>
            )}

            {result.created > 0 && (result.errors?.length ?? 0) === 0 && (
              <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">
                {`${t("common.importSuccessPrefix")} ${result.created} ${t("common.rowsUnit")}`}
              </div>
            )}

            {(result.warnings?.length ?? 0) > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
                <p className="font-semibold mb-1">
                  {locale === "ar"
                    ? `أعمدة في الملف غير معروفة وتم تجاهلها (${result.warnings?.length}):`
                    : `Columns in the file that were ignored (${result.warnings?.length}):`}
                </p>
                <p dir={locale === "ar" ? "rtl" : "ltr"}>
                  {(result.warnings ?? []).map((warning) => warning.field).join(t("ui.listSeparator"))}
                </p>
              </div>
            )}

            {errorRows.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="font-semibold text-red-800">{t("common.importFailedTitle")}</p>
                  <button onClick={downloadErrors} className="border border-red-300 text-red-800 rounded px-2 py-1 text-xs hover:bg-red-100">
                    {t("common.importDownloadErrors")}
                  </button>
                </div>
                <ul className="space-y-1 text-red-800 max-h-64 overflow-y-auto">
                  {errorRows.slice(0, PREVIEW_LIMIT).map((err, i) => (
                    <li key={i} dir={locale === "ar" ? "rtl" : "ltr"}>
                      {`${t("common.rowWord")} ${err.row}${err.field ? ` (${fieldLabel(err.field)})` : ""}: ${err.message}`}
                    </li>
                  ))}
                </ul>
                {errorRows.length > PREVIEW_LIMIT && (
                  <p className="text-xs text-red-700 mt-2">
                    {`${t("common.importMoreErrorsPrefix")} ${errorRows.length - PREVIEW_LIMIT} ${t("common.importMoreErrorsSuffix")}`}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </FormModal>
  );
}
