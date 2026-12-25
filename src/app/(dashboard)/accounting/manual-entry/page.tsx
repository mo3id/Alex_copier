"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { successMessage } from "@/lib/success-message";
import { formatNumberAr } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import DateField from "@/components/DateField";

interface CompanyOption { id: string; nameAr: string | null; name: string }
interface AccountOption { id: string; code: string; name: string; isActive: boolean }
interface Row { rowId: string; accountId: string; debit: string; credit: string }

let rowCounter = 0;
const emptyRow = (): Row => {
  rowCounter += 1;
  return { rowId: `entry-line-${rowCounter}`, accountId: "", debit: "", credit: "" };
};

/**
 * A manual adjustment entry.
 *
 * Not every correction has a document behind it — a reclass, a cleanup, an
 * auditor's adjustment. The accountant books it here: as many lines as needed,
 * both sides must agree before the save button does anything, and the reason is
 * mandatory. Once saved it is a normal journal entry, so it shows in the journal,
 * the trial balance and every report; it cannot be edited or deleted, and a
 * mistake is fixed by a second manual entry.
 */
export default function ManualEntryPage() {
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<Row[]>([emptyRow(), emptyRow()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ entryNumber: string; description: string } | null>(null);
  const reasonRef = useRef<HTMLInputElement>(null);

  // A reversing entry: the journal sends the reader here with the entry it wants
  // reversed. The same accounts come back with the debit and the credit swapped,
  // so the correction is one click and the original stays untouched.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reverseId = params.get("reverse");
    if (!reverseId) return;
    const company = params.get("company");
    if (company) setCompanyId(company);
    const query = new URLSearchParams({ entryId: reverseId });
    if (company) query.set("companyId", company);
    fetch(`/api/accounting/journal?${query.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const entry = data?.entry as
          | {
              entryNumber?: string;
              description?: string;
              date?: string;
              items?: { accountId?: string; account?: { id?: string } | null; debit: number; credit: number }[];
            }
          | undefined;
        if (!entry?.items?.length) {
          setError("تعذر تحميل القيد المطلوب عكسه.");
          return;
        }
        setRows(
          entry.items.map((line) => {
            rowCounter += 1;
            return {
              rowId: `entry-line-${rowCounter}`,
              // The API may answer with the account beside the line instead of
              // its id: both shapes have to reach the picker.
              accountId: line.accountId ?? line.account?.id ?? "",
              // Swapped on purpose: the reversal debits what was credited.
              debit: Number(line.credit) ? String(line.credit) : "",
              credit: Number(line.debit) ? String(line.debit) : "",
            };
          }),
        );
        setReason(`عكس القيد ${entry.entryNumber ?? ""}${entry.description ? ` — ${entry.description}` : ""}`.slice(0, 180));
        if (entry.date) setDate(String(entry.date).slice(0, 10));
      })
      .catch(() => setError("تعذر تحميل القيد المطلوب عكسه."));
  }, []);

  useEffect(() => {
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const list: CompanyOption[] = Array.isArray(data) ? data : data.companies || [];
        setCompanies(list);
        // A reversing entry arrives with its company already chosen; the default
        // must not overwrite it.
        if (list.length > 0) setCompanyId((current) => current || list[0].id);
      })
      .catch(() => setError("تعذر تحميل الشركات"));
  }, []);

  useEffect(() => {
    if (!companyId) return;
    fetch(`/api/accounts?companyId=${companyId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => setAccounts((data.accounts || []).filter((a: AccountOption) => a.isActive)))
      .catch(() => setError("تعذر تحميل دليل الحسابات"));
  }, [companyId]);

  const totals = useMemo(() => {
    const debit = rows.reduce((sum, row) => sum + (Number(row.debit) || 0), 0);
    const credit = rows.reduce((sum, row) => sum + (Number(row.credit) || 0), 0);
    return {
      debit: Math.round(debit * 100) / 100,
      credit: Math.round(credit * 100) / 100,
      difference: Math.round((debit - credit) * 100) / 100,
    };
  }, [rows]);

  const filled = rows.filter((row) => row.accountId && (Number(row.debit) || Number(row.credit)));
  const balanced = totals.debit > 0 && Math.abs(totals.difference) < 0.005;

  const update = (index: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = async () => {
    // A disabled button says nothing: the reader clicks «حفظ القيد» and the
    // screen does not move, so they cannot tell what is missing. Every refusal
    // now names the field and puts the cursor in it.
    if (!reason.trim()) {
      setError("البيان مطلوب — اكتب سبب القيد (5 حروف على الأقل) قبل الحفظ.");
      reasonRef.current?.focus();
      return;
    }
    if (reason.trim().length < 5) {
      setError("البيان قصير — لازم 5 حروف على الأقل تشرح سبب القيد.");
      reasonRef.current?.focus();
      return;
    }
    if (filled.length < 2) {
      setError("القيد محتاج سطرين على الأقل: حساب ومبلغ في كل سطر.");
      return;
    }
    if (!balanced) {
      setError(`القيد غير متوازن — المدين ${formatNumberAr(totals.debit)} والدائن ${formatNumberAr(totals.credit)}. لازم يتساووا قبل الحفظ.`);
      return;
    }
    setSaving(true);
    setError("");
    setSaved(null);
    try {
      const response = await fetch("/api/accounting/manual-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          date,
          reason: reason.trim(),
          lines: filled.map((row) => ({
            accountId: row.accountId,
            debit: Number(row.debit) || 0,
            credit: Number(row.credit) || 0,
          })),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || "تعذر حفظ القيد");
        return;
      }
      setSaved({ entryNumber: data.entry?.entryNumber ?? "", description: data.entry?.description ?? "" });
      setRows([emptyRow(), emptyRow()]);
      setReason("");
    } catch {
      setError("تعذر الاتصال بالسيرفر");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />قيد تسوية يدوي</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          للتصحيحات اللي مفيش وراها مستند: إعادة تصنيف، تسوية، أو تعديل مطلوب من المراجع. القيد لازم يتوازن، والسبب إلزامي.
          القيد بعد الحفظ ما يتعدلش ولا يتمسح — التصحيح بقيد يدوي تاني.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm">
          الشركة
          <select
            className="mt-1 w-full rounded-lg border p-2"
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
          >
            {companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.nameAr || company.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          تاريخ القيد
          <DateField
            className="mt-1 w-full rounded-lg border p-2"
            value={date}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(iso) => setDate(iso)}
          />
        </label>
        <label className="text-sm">
          البيان — سبب القيد (إلزامي)
          <input
            ref={reasonRef}
            aria-invalid={error.startsWith("البيان") ? true : undefined}
            className="mt-1 w-full rounded-lg border p-2"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="مثال: تسوية تنظيف بيانات اختبار يوم 18/12"
          />
        </label>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="p-2 text-right">الحساب</th>
              <th className="p-2 text-right">مدين</th>
              <th className="p-2 text-right">دائن</th>
              <th className="p-2 text-right"> </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.rowId} className="border-t">
                <td className="p-2">
                  <select
                    className="w-full rounded-lg border p-2"
                    value={row.accountId}
                    onChange={(event) => update(index, { accountId: event.target.value })}
                  >
                    <option value="">اختر الحساب</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.code} — {account.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-2">
                  <input
                    inputMode="decimal"
                    className="w-32 rounded-lg border p-2"
                    value={row.debit}
                    onChange={(event) => update(index, { debit: event.target.value, credit: "" })}
                  />
                </td>
                <td className="p-2">
                  <input
                    inputMode="decimal"
                    className="w-32 rounded-lg border p-2"
                    value={row.credit}
                    onChange={(event) => update(index, { credit: event.target.value, debit: "" })}
                  />
                </td>
                <td className="p-2">
                  <button
                    type="button"
                    className="rounded-lg border px-3 py-1"
                    onClick={() => setRows((current) => (current.length > 2 ? current.filter((_, i) => i !== index) : current))}
                  >
                    حذف السطر
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted/30 font-semibold">
            <tr>
              <td className="p-2">الإجمالي</td>
              <td className="p-2">{formatNumberAr(totals.debit)}</td>
              <td className="p-2">{formatNumberAr(totals.credit)}</td>
              <td className="p-2">
                {Math.abs(totals.difference) < 0.005 ? "متوازن" : `الفرق ${formatNumberAr(totals.difference)}`}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="rounded-lg border px-3 py-2" onClick={() => setRows((c) => [...c, emptyRow()])}>
          إضافة سطر
        </button>
        <button
          type="button"
          className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
          disabled={saving}
          onClick={save}
        >
          {saving ? "جاري الحفظ..." : "حفظ القيد"}
        </button>
        {!balanced && totals.debit > 0 && <span className="text-sm text-destructive">القيد غير متوازن — لازم المدين يساوي الدائن</span>}
      </div>

      {error && <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
      {saved && (
        <div className="rounded-lg border border-green-600/40 bg-green-600/10 p-3 text-sm">
          {successMessage({ action: "saved", entity: "قيد", reference: saved.entryNumber })} — {saved.description}
        </div>
      )}
    </div>
  );
}
