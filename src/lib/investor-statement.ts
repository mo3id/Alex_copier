import { esc } from "@/lib/html-escape";
import { getEgyptMonth, getEgyptYear } from "@/lib/datetime";

export interface InvestorStatementInput {
  id: string;
  name: string;
  companyId?: string | null;
  companyName?: string | null;
  investedAmount: number;
  ownershipPct?: number | null;
  monthlyProfit: number;
  isActive?: boolean;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface InvestorDistributionLite {
  id: string;
  investorId?: string;
  amount: number;
  paidAt?: string | Date | null;
  createdAt: string | Date;
  cycle?: {
    id: string;
    cycleDate?: string | Date | null;
    notes?: string | null;
  } | null;
}

export interface InvestorTreasuryTxLite {
  id: string;
  voucherNumber: string;
  voucherType: string;
  direction: "IN" | "OUT" | string;
  amount: number;
  transactionDate: string | Date;
  description: string;
  status?: string;
  reversedTransactionId?: string | null;
  treasuryId?: string | null;
  treasury?: { id: string; name: string; type?: string } | null;
  createdAt?: string | Date;
}

export interface InvestorStatementEntry {
  kind: "PROFIT" | "PAYMENT" | "CAPITAL_IN";
  id: string;
  date: string;
  docNumber: string;
  docType: string;
  label: string;
  debit: number; // مدين (منصرف للمستثمر)
  credit: number; // دائن (ربح مستحق للمستثمر)
  runningBalance: number; // الرصيد التراكمي المستحق للمستثمر
  treasuryId?: string | null;
  treasuryName?: string | null;
  editable?: boolean;
  deletable?: boolean;
  isAutoMonthly?: boolean;
}

export interface InvestorStatement {
  investorId: string;
  investorName: string;
  companyName?: string | null;
  investedAmount: number;
  ownershipPct: number | null;
  monthlyProfit: number;
  entries: InvestorStatementEntry[];
  profitsCount: number;
  paymentsCount: number;
  totalProfits: number; // إجمالي الأرباح المستحقة (دائن)
  totalPaid: number; // إجمالي الدفعات المصروفة (مدين)
  totalCapitalDeposited: number; // إيداعات / تمويلات واردة للخزينة
  balance: number; // صافي المتبقي من الأرباح للمستثمر (دائن)
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toIsoDate(value: string | Date | null | undefined, fallback = new Date()): string {
  if (!value) return fallback.toISOString();
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback.toISOString() : d.toISOString();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function activeNonReversedInvestorTxs<
  T extends { id: string; status?: string; reversedTransactionId?: string | null },
>(rows: T[]): T[] {
  const posted = rows.filter((r) => !r.status || r.status === "POSTED");
  const reversedTargets = new Set(
    posted.map((r) => r.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  return posted.filter((r) => !r.reversedTransactionId && !reversedTargets.has(r.id));
}

/**
 * Builds the canonical chronological ledger & profit balance for an investor.
 *
 * Accrued profits ("دائن"):
 * - Every explicit `InvestorDistribution` row recorded for the investor.
 * - Plus automatic monthly profit accruals (`investor.monthlyProfit`) for each
 *   active calendar month from `investor.createdAt` through `asOfDate` that
 *   does not already have an explicit distribution record (preventing double-counting).
 *
 * Payments ("مدين"):
 * - Every active (non-reversed, POSTED) `OUT` TreasuryTransaction linked to the investor.
 *
 * Capital/funding deposits (`IN` TreasuryTransactions) are shown in the ledger for
 * visibility and summed in `totalCapitalDeposited`, without altering the payable
 * profit balance.
 */
export function buildInvestorStatement(
  investor: InvestorStatementInput,
  distributions: InvestorDistributionLite[] = [],
  treasuryTransactions: InvestorTreasuryTxLite[] = [],
  asOfDate: Date = new Date(),
): InvestorStatement {
  const rawEntries: Array<Omit<InvestorStatementEntry, "runningBalance"> & { sortOrder: number }> = [];
  const explicitMonthKeys = new Set<string>();

  for (const dist of distributions) {
    const amount = round2(Number(dist.amount) || 0);
    if (amount <= 0) continue;
    const rawDate = dist.cycle?.cycleDate || dist.createdAt;
    const isoDate = toIsoDate(rawDate, asOfDate);
    const parsed = new Date(isoDate);
    const y = getEgyptYear(parsed);
    const m = getEgyptMonth(parsed);
    explicitMonthKeys.add(`${y}-${pad2(m)}`);

    const noteSuffix = dist.cycle?.notes?.trim() ? ` — ${dist.cycle.notes.trim()}` : "";
    rawEntries.push({
      kind: "PROFIT",
      id: dist.id,
      date: isoDate,
      docNumber: `DIST-${y}/${pad2(m)}`,
      docType: "توزيع أرباح",
      label: `استحقاق أرباح شهر ${m}/${y}${noteSuffix}`,
      debit: 0,
      credit: amount,
      editable: false,
      deletable: true,
      isAutoMonthly: false,
      sortOrder: 0,
    });
  }

  const monthlyProfit = round2(Number(investor.monthlyProfit) || 0);
  if (monthlyProfit > 0) {
    const startRaw = investor.createdAt ? new Date(investor.createdAt) : asOfDate;
    const startDate = Number.isNaN(startRaw.getTime()) ? asOfDate : startRaw;
    const endRaw =
      investor.isActive === false && investor.updatedAt ? new Date(investor.updatedAt) : asOfDate;
    const endDate = Number.isNaN(endRaw.getTime()) ? asOfDate : endRaw;

    const startYear = getEgyptYear(startDate);
    const startMonth = getEgyptMonth(startDate);
    const endYear = getEgyptYear(endDate);
    const endMonth = getEgyptMonth(endDate);

    let curY = startYear;
    let curM = startMonth;
    let guard = 0;

    while ((curY < endYear || (curY === endYear && curM <= endMonth)) && guard < 240) {
      guard++;
      const key = `${curY}-${pad2(curM)}`;
      if (!explicitMonthKeys.has(key)) {
        const isCreationMonth = curY === startYear && curM === startMonth;
        const entryDate = isCreationMonth
          ? toIsoDate(startDate, asOfDate)
          : `${curY}-${pad2(curM)}-01T00:00:00.000Z`;
        rawEntries.push({
          kind: "PROFIT",
          id: `monthly-${key}`,
          date: entryDate,
          docNumber: `${curY}/${pad2(curM)}`,
          docType: "ربح شهري مستحق",
          label: `الربح الشهري المستحق — شهر ${curM}/${curY}`,
          debit: 0,
          credit: monthlyProfit,
          editable: false,
          deletable: false,
          isAutoMonthly: true,
          sortOrder: 0,
        });
      }
      curM++;
      if (curM > 12) {
        curM = 1;
        curY++;
      }
    }
  }

  const activeTxs = activeNonReversedInvestorTxs(treasuryTransactions);
  let totalCapitalDeposited = 0;

  for (const tx of activeTxs) {
    const amount = round2(Number(tx.amount) || 0);
    if (amount <= 0) continue;
    const isoDate = toIsoDate(tx.transactionDate || tx.createdAt, asOfDate);

    if (tx.direction === "OUT" || tx.voucherType === "PAYMENT") {
      rawEntries.push({
        kind: "PAYMENT",
        id: tx.id,
        date: isoDate,
        docNumber: tx.voucherNumber || "—",
        docType: "دفعة أرباح",
        label: tx.description || `صرف دفعة أرباح للمستثمر ${investor.name}`,
        debit: amount,
        credit: 0,
        treasuryId: tx.treasuryId ?? tx.treasury?.id ?? null,
        treasuryName: tx.treasury?.name ?? null,
        editable: true,
        deletable: true,
        sortOrder: 1,
      });
    } else if (tx.direction === "IN" || tx.voucherType === "RECEIPT") {
      totalCapitalDeposited = round2(totalCapitalDeposited + amount);
      rawEntries.push({
        kind: "CAPITAL_IN",
        id: tx.id,
        date: isoDate,
        docNumber: tx.voucherNumber || "—",
        docType: "إيداع / تمويل",
        label: `${tx.description || "إيداع مستثمر بالخزينة"} (لا يؤثر على رصيد الأرباح)`,
        debit: 0,
        credit: 0,
        treasuryId: tx.treasuryId ?? tx.treasury?.id ?? null,
        treasuryName: tx.treasury?.name ?? null,
        editable: false,
        deletable: false,
        sortOrder: 2,
      });
    }
  }

  rawEntries.sort((a, b) => {
    const tA = new Date(a.date).getTime();
    const tB = new Date(b.date).getTime();
    if (tA !== tB) return tA - tB;
    return a.sortOrder - b.sortOrder;
  });

  let running = 0;
  let totalProfits = 0;
  let totalPaid = 0;
  let profitsCount = 0;
  let paymentsCount = 0;
  let lastPaymentDate: string | null = null;
  let lastPaymentAmount: number | null = null;

  const entries: InvestorStatementEntry[] = rawEntries.map(({ sortOrder: _sort, ...entry }) => {
    void _sort;
    if (entry.kind === "PROFIT") {
      totalProfits = round2(totalProfits + entry.credit);
      profitsCount++;
      running = round2(running + entry.credit);
    } else if (entry.kind === "PAYMENT") {
      totalPaid = round2(totalPaid + entry.debit);
      paymentsCount++;
      running = round2(running - entry.debit);
      lastPaymentDate = entry.date.split("T")[0] || entry.date;
      lastPaymentAmount = entry.debit;
    }
    return {
      ...entry,
      runningBalance: running,
    };
  });

  return {
    investorId: investor.id,
    investorName: investor.name,
    companyName: investor.companyName ?? null,
    investedAmount: round2(Number(investor.investedAmount) || 0),
    ownershipPct: investor.ownershipPct ?? null,
    monthlyProfit,
    entries,
    profitsCount,
    paymentsCount,
    totalProfits,
    totalPaid,
    totalCapitalDeposited,
    balance: round2(totalProfits - totalPaid),
    lastPaymentDate,
    lastPaymentAmount,
  };
}

export function buildInvestorStatementPrintHtml(
  statement: InvestorStatement,
  generatedAt: string,
): string {
  const rows = statement.entries
    .map((e) => {
      const dateStr = typeof e.date === "string" ? e.date.split("T")[0] : "";
      const badgeClass =
        e.kind === "PAYMENT"
          ? "badge-debit"
          : e.kind === "CAPITAL_IN"
            ? "badge-neutral"
            : "badge-credit";

      return `<tr>
        <td style="text-align:center">${esc(dateStr)}</td>
        <td style="text-align:center;font-weight:bold">${esc(e.docNumber || "—")}</td>
        <td><span class="badge ${badgeClass}">${esc(e.docType)}</span></td>
        <td>${esc(e.label)}${e.treasuryName ? ` <span style="color:#64748b">(${esc(e.treasuryName)})</span>` : ""}</td>
        <td style="text-align:right;color:#047857;font-weight:bold">${e.debit > 0 ? esc(e.debit.toLocaleString("ar-EG").replace(/\u061C/g, "")) + " ج.م" : "0"}</td>
        <td style="text-align:right;color:#1e40af;font-weight:bold">${e.credit > 0 ? esc(e.credit.toLocaleString("ar-EG").replace(/\u061C/g, "")) + " ج.م" : "0"}</td>
        <td style="text-align:right;font-weight:bold;color:#b45309">${esc(e.runningBalance.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</td>
      </tr>`;
    })
    .join("");

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
    <title>كشف حساب مستثمر — ${esc(statement.investorName)}</title>
    <style>
      @page { size: A4 portrait; margin: 12mm; }
      body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; font-size: 11pt; color: #0f172a; margin: 0; padding: 10px; background: #fff; }
      .header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; }
      .header-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
      .title { font-size: 20pt; font-weight: 900; margin: 0; color: #0f172a; }
      .subtitle { font-size: 11pt; color: #475569; margin-top: 4px; }
      .meta { text-align: left; font-size: 10pt; color: #334155; }
      .summary-cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 14px; }
      .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
      .card-title { font-size: 9pt; color: #64748b; font-weight: bold; margin-bottom: 4px; }
      .card-val { font-size: 12.5pt; font-weight: 900; }
      .card-amber { background: #fffbeb; border-color: #fde68a; }
      .card-amber .card-val { color: #b45309; }
      .card-blue { background: #eff6ff; border-color: #bfdbfe; }
      .card-blue .card-val { color: #1e40af; }
      .card-green { background: #f0fdf4; border-color: #bbf7d0; }
      .card-green .card-val { color: #15803d; }
      table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 10pt; }
      th, td { border: 1px solid #cbd5e1; padding: 7px 9px; vertical-align: middle; }
      th { background: #f1f5f9; font-weight: 800; color: #1e293b; font-size: 9.5pt; }
      tfoot tr { background: #f8fafc; font-weight: 900; border-top: 2px solid #0f172a; }
      .badge { display: inline-block; padding: 2px 7px; border-radius: 9999px; font-size: 8.5pt; font-weight: bold; }
      .badge-credit { background: #dbeafe; color: #1e40af; }
      .badge-debit { background: #dcfce7; color: #15803d; }
      .badge-neutral { background: #f3e8ff; color: #6b21a8; }
      .footer-note { font-size: 9pt; color: #64748b; margin-top: 16px; border-top: 1px dashed #cbd5e1; padding-top: 8px; }
    </style>
    </head><body>
    <div class="header">
      <div class="header-top">
        <div>
          <h1 class="title">كشف حساب مستثمر (الأرباح والدفعات)</h1>
          <p class="subtitle">المستثمر: <b>${esc(statement.investorName)}</b>${statement.companyName ? ` — ${esc(statement.companyName)}` : ""}</p>
          <p class="subtitle">رأس المال: <b>${esc(statement.investedAmount.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</b> • الربح الشهري: <b>${esc(statement.monthlyProfit.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</b>${statement.ownershipPct != null ? ` • نسبة الملكية: <b>${esc(statement.ownershipPct)}%</b>` : ""}</p>
        </div>
        <div class="meta">
          <p><b>تاريخ الطباعة:</b> ${esc(generatedAt)}</p>
          <p><b>العملة:</b> جنيه مصري (EGP)</p>
        </div>
      </div>
      <div class="summary-cards">
        <div class="card card-blue">
          <div class="card-title">إجمالي الأرباح المستحقة (دائن)</div>
          <div class="card-val">${esc(statement.totalProfits.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</div>
        </div>
        <div class="card card-green">
          <div class="card-title">إجمالي الدفعات المصروفة (مدين)</div>
          <div class="card-val">${esc(statement.totalPaid.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</div>
        </div>
        <div class="card card-amber">
          <div class="card-title">${statement.balance >= 0 ? "صافي الأرباح المستحقة" : "دفعة مقدمة"}</div>
          <div class="card-val">${esc(Math.abs(statement.balance).toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</div>
        </div>
        <div class="card">
          <div class="card-title">آخر دفعة منصرفة</div>
          <div class="card-val" style="font-size:11pt">
            ${statement.lastPaymentAmount ? esc(statement.lastPaymentAmount.toLocaleString("ar-EG").replace(/\u061C/g, "")) + " ج.م" : "—"}
            <span style="display:block;font-size:8.5pt;color:#64748b;font-weight:normal">${statement.lastPaymentDate ? esc(statement.lastPaymentDate) : ""}</span>
          </div>
        </div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:12%">التاريخ</th>
          <th style="width:12%">رقم السند / المرجع</th>
          <th style="width:14%">النوع</th>
          <th>البيان والتفاصيل</th>
          <th style="width:13%">مدين (منصرف)</th>
          <th style="width:13%">دائن (أرباح)</th>
          <th style="width:14%">الرصيد التراكمي</th>
        </tr>
      </thead>
      <tbody>
        ${rows || '<tr><td colspan="7" style="text-align:center;padding:24px;color:#94a3b8">لا توجد حركات مسجلة</td></tr>'}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right">الإجمالي العام للحساب:</td>
          <td style="text-align:right;color:#047857">${esc(statement.totalPaid.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</td>
          <td style="text-align:right;color:#1e40af">${esc(statement.totalProfits.toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م</td>
          <td style="text-align:right;color:#b45309">${esc(Math.abs(statement.balance).toLocaleString("ar-EG").replace(/\u061C/g, ""))} ج.م${statement.balance < 0 ? " (دفعة مقدمة)" : ""}</td>
        </tr>
      </tfoot>
    </table>

    <div class="footer-note">
      <p>• كشف الحساب صادر من نظام Alex Copier ERP. الرصيد التراكمي يمثل صافي الأرباح المستحقة للمستثمر بعد خصم الدفعات المصروفة.</p>
    </div>

    <script>window.onload=()=>window.print()</script>
    </body></html>`;
}
