"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { buildPrintTable, type PrintMetaField } from "@/lib/print-document";
import { formatNumberAr } from "@/lib/format-number";

/**
 * An accounting report as its own page.
 *
 * The journal, the ledger and the trial balance used to print by building the
 * sheet in the browser and handing it to a hidden frame. When the popup was
 * blocked the browser printed the app screen instead — sidebar, filters and all.
 * A report now has an address: the print button opens this page, the page reads
 * the same API the screen reads, and the sheet prints itself. Reopening the link
 * prints the same report again, which is what a printed report should do.
 *
 * The journal walks every page of the filtered list, not the 25 rows that happen
 * to be on the screen: a printed journal that stops at the first page is a
 * different report from the one the reader asked for.
 */

type Kind = "journal" | "ledger" | "trial";

interface Labels {
  journal: string;
  ledger: string;
  trial: string;
  company: string;
  account: string;
  period: string;
  rows: string;
  entryNumber: string;
  date: string;
  description: string;
  debit: string;
  credit: string;
  balance: string;
  code: string;
  opening: string;
  movementDebit: string;
  movementCredit: string;
  openingDebit: string;
  openingCredit: string;
  closingDebit: string;
  closingCredit: string;
  totals: string;
  reversals: string;
  hidden: string;
  shown: string;
  balanced: string;
  notBalanced: string;
  failed: string;
  empty: string;
}

const LABELS: Record<"ar" | "en", Labels> = {
  ar: {
    journal: "دفتر اليومية",
    ledger: "دفتر الأستاذ",
    trial: "ميزان المراجعة",
    company: "الشركة",
    account: "الحساب",
    period: "الفترة",
    rows: "عدد الصفوف",
    entryNumber: "رقم القيد",
    date: "التاريخ",
    description: "البيان",
    debit: "مدين",
    credit: "دائن",
    balance: "الرصيد",
    code: "الكود",
    opening: "رصيد أول الفترة",
    movementDebit: "حركة مدينة",
    movementCredit: "حركة دائنة",
    openingDebit: "أول الفترة مدين",
    openingCredit: "أول الفترة دائن",
    closingDebit: "آخر الفترة مدين",
    closingCredit: "آخر الفترة دائن",
    totals: "الإجمالي",
    reversals: "القيود الملغاة",
    hidden: "مخفية",
    shown: "ظاهرة",
    balanced: "الميزان متوازن",
    notBalanced: "الميزان غير متوازن — الفرق",
    failed: "تعذر تجهيز التقرير للطباعة. اطبع تاني من الشاشة.",
    empty: "لا توجد بيانات للطباعة في الفترة المحددة.",
  },
  en: {
    journal: "Journal",
    ledger: "Ledger",
    trial: "Trial balance",
    company: "Company",
    account: "Account",
    period: "Period",
    rows: "Rows",
    entryNumber: "Entry no.",
    date: "Date",
    description: "Description",
    debit: "Debit",
    credit: "Credit",
    balance: "Balance",
    code: "Code",
    opening: "Opening balance",
    movementDebit: "Movement debit",
    movementCredit: "Movement credit",
    openingDebit: "Opening debit",
    openingCredit: "Opening credit",
    closingDebit: "Closing debit",
    closingCredit: "Closing credit",
    totals: "Total",
    reversals: "Cancelled entries",
    hidden: "hidden",
    shown: "shown",
    balanced: "The trial balance agrees",
    notBalanced: "The trial balance does not agree — difference",
    failed: "The report could not be prepared for printing. Print it again from the screen.",
    empty: "There is nothing to print for the selected period.",
  },
};

interface JournalEntryLine {
  debit: number;
  credit: number;
  account: { code: string; name: string };
}

interface JournalEntryRow {
  entryNumber: string;
  date: string;
  description: string;
  items: JournalEntryLine[];
}

interface TrialRow {
  code: string;
  name: string;
  openingDebit: number;
  openingCredit: number;
  movementDebit: number;
  movementCredit: number;
  closingDebit: number;
  closingCredit: number;
}

const PAGE_SIZE = 100;
/** A printed journal is a document, not a dump: past this the reader is told. */
const MAX_JOURNAL_PAGES = 100;

function printNumber(value: number | null | undefined): string {
  return value ? formatNumberAr(Number(value)) : "";
}

function arabicDate(value: string): string {
  return new Date(value).toLocaleDateString("ar-EG-u-nu-latn");
}

export default function ReportPrintPage() {
  const routeParams = useParams<{ kind: string }>();
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const search = new URLSearchParams(window.location.search);
      const kind: Kind = routeParams?.kind === "ledger" ? "ledger" : routeParams?.kind === "trial" ? "trial" : "journal";
      const lang: "ar" | "en" = search.get("lang") === "en" ? "en" : "ar";
      const locale = lang;
      const labels = LABELS[lang];
      // A report link has to work on its own: opened without a company it uses
      // the reader's first company, and opened without a period it uses the
      // current month — the same defaults the screen starts on. It used to fail
      // with «تعذر تجهيز التقرير» because the API answered COMPANY_REQUIRED.
      let companyId = search.get("companyId") ?? "";
      const period = search.get("period") ?? "";
      const from = search.get("from") ?? "";
      const to = search.get("to") ?? "";

      const meta: PrintMetaField[] = [];
      let title = labels.journal;
      let headers: string[] = [];
      let body: string[][] = [];

      try {
        const companiesRes = await fetch("/api/companies", { cache: "no-store" });
        const companies = (await companiesRes.json().catch(() => [])) as Array<{ id: string; name: string; nameAr?: string | null; isActive?: boolean }>;
        const list = Array.isArray(companies) ? companies : [];
        if (!companyId) {
          const fallback = list.find((c) => c.isActive !== false) ?? list[0];
          if (fallback) companyId = fallback.id;
          // A default that lands on a company with no books prints an empty
          // sheet. Prefer the first company that actually has entries in the
          // period; the sheet names the company it printed, so nothing is hidden
          // and the reader can see which company they are holding.
          for (const candidate of list) {
            const probe = new URLSearchParams({ companyId: candidate.id, page: "1", pageSize: "1" });
            probe.set("period", period || "thisMonth");
            if (from) probe.set("from", from);
            if (to) probe.set("to", to);
            const probeRes = await fetch(`/api/accounting/journal?${probe.toString()}`, { cache: "no-store" });
            if (!probeRes.ok) continue;
            const probeData = (await probeRes.json().catch(() => null)) as { total?: number } | null;
            if ((probeData?.total ?? 0) > 0) {
              companyId = candidate.id;
              break;
            }
          }
        }
        const company = list.find((c) => c.id === companyId);
        if (company) meta.push({ label: labels.company, value: company.nameAr || company.name });

        const periodQuery = new URLSearchParams();
        if (companyId) periodQuery.set("companyId", companyId);
        periodQuery.set("period", period || "thisMonth");
        if (from) periodQuery.set("from", from);
        if (to) periodQuery.set("to", to);

        if (kind === "journal") {
          title = labels.journal;
          const hideReversals = search.get("hideReversals") === "1";
          const entries: JournalEntryRow[] = [];
          let periodText = "";
          let totalDebit = 0;
          let totalCredit = 0;
          let pageNumber = 1;
          let pages = 1;
          do {
            const query = new URLSearchParams(periodQuery);
            query.set("page", String(pageNumber));
            query.set("pageSize", String(PAGE_SIZE));
            query.set("sort", "date");
            query.set("dir", "asc");
            if (hideReversals) query.set("hideReversals", "1");
            const res = await fetch(`/api/accounting/journal?${query.toString()}`, { cache: "no-store" });
            if (!res.ok) throw new Error("journal");
            const data = (await res.json()) as {
              entries?: JournalEntryRow[];
              pages?: number;
              totals?: { debit: number; credit: number };
              period?: { label?: string };
            };
            if (pageNumber === 1) {
              periodText = data.period?.label ?? "";
              totalDebit = Number(data.totals?.debit ?? 0);
              totalCredit = Number(data.totals?.credit ?? 0);
            }
            entries.push(...(data.entries ?? []));
            pages = Math.max(1, Number(data.pages ?? 1));
            pageNumber += 1;
          } while (pageNumber <= pages && pageNumber <= MAX_JOURNAL_PAGES);

          headers = [labels.entryNumber, labels.date, labels.account, labels.debit, labels.credit, labels.description];
          for (const entry of entries) {
            entry.items.forEach((line, index) => {
              body.push([
                index === 0 ? entry.entryNumber : "",
                index === 0 ? arabicDate(entry.date) : "",
                `${line.account.code} — ${line.account.name}`,
                printNumber(line.debit),
                printNumber(line.credit),
                index === 0 ? entry.description : "",
              ]);
            });
          }
          if (periodText) meta.push({ label: labels.period, value: periodText });
          meta.push({ label: labels.rows, value: formatNumberAr(entries.length) });
          meta.push({ label: labels.totals, value: `${formatNumberAr(totalDebit)} / ${formatNumberAr(totalCredit)}` });
          meta.push({ label: labels.reversals, value: hideReversals ? labels.hidden : labels.shown });
        } else if (kind === "ledger") {
          title = labels.ledger;
          const accountId = search.get("accountId") ?? "";
          const query = new URLSearchParams(periodQuery);
          if (accountId) query.set("accountId", accountId);
          const res = await fetch(`/api/accounting/ledger?${query.toString()}`, { cache: "no-store" });
          if (!res.ok) throw new Error("ledger");
          const data = (await res.json()) as {
            account?: { code: string; name: string };
            openingBalance?: number;
            rows?: Array<{ date: string; entryNumber: string; description: string | null; debit: number; credit: number; balance: number }>;
            totals?: { debit: number; credit: number; closing: number };
            period?: { label?: string };
          };
          if (data.period?.label) meta.push({ label: labels.period, value: data.period.label });
          if (data.account) meta.push({ label: labels.account, value: `${data.account.code} — ${data.account.name}` });
          meta.push({ label: labels.opening, value: formatNumberAr(Number(data.openingBalance ?? 0)) });
          headers = [labels.date, labels.entryNumber, labels.description, labels.debit, labels.credit, labels.balance];
          body = (data.rows ?? []).map((row) => [
            arabicDate(row.date),
            row.entryNumber,
            row.description || "",
            printNumber(row.debit),
            printNumber(row.credit),
            formatNumberAr(row.balance),
          ]);
          meta.push({ label: labels.rows, value: formatNumberAr((data.rows ?? []).length) });
          meta.push({
            label: labels.totals,
            value: `${formatNumberAr(Number(data.totals?.debit ?? 0))} / ${formatNumberAr(Number(data.totals?.credit ?? 0))}`,
          });
          meta.push({ label: labels.balance, value: formatNumberAr(Number(data.totals?.closing ?? 0)) });
        } else {
          title = labels.trial;
          const movementOnly = search.get("movementOnly") === "1";
          const query = new URLSearchParams(periodQuery);
          if (movementOnly) query.set("opening", "0");
          const res = await fetch(`/api/accounting/trial-balance?${query.toString()}`, { cache: "no-store" });
          if (!res.ok) throw new Error("trial");
          const data = (await res.json()) as {
            rows?: TrialRow[];
            totals?: Record<string, number>;
            period?: { label?: string };
            balanced?: boolean;
            difference?: number;
          };
          if (data.period?.label) meta.push({ label: labels.period, value: data.period.label });
          headers = movementOnly
            ? [labels.code, labels.account, labels.movementDebit, labels.movementCredit]
            : [
                labels.code,
                labels.account,
                labels.openingDebit,
                labels.openingCredit,
                labels.movementDebit,
                labels.movementCredit,
                labels.closingDebit,
                labels.closingCredit,
              ];
          body = (data.rows ?? []).map((row) =>
            movementOnly
              ? [row.code, row.name, printNumber(row.movementDebit), printNumber(row.movementCredit)]
              : [
                  row.code,
                  row.name,
                  printNumber(row.openingDebit),
                  printNumber(row.openingCredit),
                  printNumber(row.movementDebit),
                  printNumber(row.movementCredit),
                  printNumber(row.closingDebit),
                  printNumber(row.closingCredit),
                ],
          );
          meta.push({ label: labels.rows, value: formatNumberAr((data.rows ?? []).length) });
          meta.push({
            label: data.balanced === false ? labels.notBalanced : labels.balanced,
            value: data.balanced === false ? formatNumberAr(Number(data.difference ?? 0)) : "✓",
          });
        }
      } catch {
        if (!cancelled) setMessage(labels.failed);
        return;
      }

      if (cancelled) return;

      if (body.length === 0) {
        setMessage(labels.empty);
        return;
      }

      const html = buildPrintTable(title, headers, body, locale, meta, { keepAllColumns: true });
      const printable = html.includes("</body>")
        ? html.replace(
            "</body>",
            "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},250)})</script></body>",
          )
        : html;
      document.open();
      document.write(printable);
      document.close();
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [routeParams]);

  if (!message) return null;
  return <p style={{ fontFamily: "system-ui, sans-serif", padding: "24px" }}>{message}</p>;
}
