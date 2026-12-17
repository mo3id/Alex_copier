import { prisma } from "./prisma";

export type StatementRowType = "SALE" | "PAYMENT" | "RETURN" | "SETTLEMENT" | "TRADE_IN";

export interface StatementRow {
  id: string;
  type: StatementRowType;
  date: string; // ISO datetime used for display + sort
  ref: string | null; // human reference (order number / settlement number / notes / reason)
  description: string | null;
  debit: number; // column value: money that increases the customer's debt (مدين)
  credit: number; // column value: money that reduces the customer's debt (دائن)
  amount: number; // derived signed movement (debit - credit): positive increases the debt
  balance: number; // running debt balance after this row
  finalized: boolean; // whether this row participates in the running balance
  companyId: string | null; // the company the movement was posted to, when it names one
}

/**
 * One part of the customer's account. Every row belongs to exactly one part, so
 * the parts always add up to the consolidated statement:
 *  - COMPANY: the movements posted to that company (its own invoices, payments,
 *    returns and settlements).
 *  - UNASSIGNED: movements saved without a company. They stay visible under
 *    «بدون شركة» instead of being folded into a company they were never posted to.
 *  - OPENING: the part of the debt that the recorded movements do not explain
 *    (imported balances, historical drift). It belongs to the account, not to a
 *    company, so it only rides on the consolidated view.
 */
export type StatementPartKind = "COMPANY" | "UNASSIGNED" | "OPENING";

export interface StatementPart {
  key: string;
  kind: StatementPartKind;
  companyId: string | null;
  companyName: string | null;
  rowCount: number;
  totalBilled: number;
  totalPaid: number;
  closingBalance: number;
  creditBalance: number;
}

export interface CustomerStatement {
  customerId: string;
  customerName: string;
  companyName: string | null;
  phone: string | null;
  rows: StatementRow[];
  openingBalance: number;
  totalBilled: number; // total billed inside the selected parts
  totalPaid: number; // total credited inside the selected parts
  creditBalance: number; // money under the customer's account when closingBalance is negative
  closingBalance: number;
  /** Every part of the account, whatever the current selection is. */
  parts: StatementPart[];
  /** The part keys this response covers. Empty means the whole account. */
  selectedPartKeys: string[];
  /** True when the caller narrowed the statement to a set of companies. */
  filtered: boolean;
  /** Debt the recorded movements do not explain. Only rides on the consolidated view. */
  unallocatedOpening: number;
}

export interface StatementOptions {
  /**
   * Company ids to include. A null entry selects the movements that carry no
   * company. An empty list (or omitting the option) means the whole account.
   */
  companyIds?: (string | null)[];
}

export const UNASSIGNED_PART_KEY = "__unassigned__";
export const OPENING_PART_KEY = "__opening__";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function companyKey(companyId: string | null): string {
  return companyId ? `company:${companyId}` : UNASSIGNED_PART_KEY;
}

async function loadCompanyNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const finder = prisma.company?.findMany;
  if (typeof finder !== "function") return new Map();
  const rows = await finder({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Build a full chronological statement for a customer by merging every
 * financial movement: sales invoices, payments, sale returns, and settlements.
 *
 * Balance convention: rows are sorted by (date, createdAt). Each row carries a
 * `debit` (مدين) and `credit` (دائن) column. Invoices billed on credit add to
 * debit; cash invoices are fully covered the same instant so they appear with
 * debit === credit and therefore do not change the balance. Payments, approved
 * returns, and collected settlements reduce the debt and appear under credit.
 * The running `balance` therefore ends at the remaining debt.
 *
 * Company selector: pass `options.companyIds` to narrow the statement to some of
 * the customer's companies. Each movement is counted under the company it was
 * actually posted to, so a company's statement is that company's own rows and
 * nothing else. The consolidated view is the sum of the parts, which keeps
 * «كل الشركات» equal to the sum of the per-company statements exactly.
 */
export async function buildCustomerStatement(
  customerId: string,
  options: StatementOptions = {},
): Promise<CustomerStatement | null> {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, name: true, companyName: true, phone: true, totalDebt: true, remainingDebt: true },
  });
  if (!customer) return null;

  const treasuryTxFinder = prisma.treasuryTransaction?.findMany;
  const [salesOrders, payments, returns, settlements, treasuryCustomerTxs] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { customerId },
      select: {
        id: true,
        total: true,
        paymentMethod: true,
        tradeInTotal: true,
        orderDate: true,
        createdAt: true,
        status: true,
        notes: true,
        companyId: true,
      },
      orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
    }),
    prisma.customerPayment.findMany({
      where: { customerId },
      select: { id: true, amount: true, paymentDate: true, createdAt: true, notes: true, companyId: true },
      orderBy: { paymentDate: "asc" },
    }),
    prisma.returnTransaction.findMany({
      where: { customerId, type: "SALE_RETURN", status: { in: ["APPROVED", "COMPLETED"] } },
      select: { id: true, total: true, createdAt: true, reason: true, status: true, companyId: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.settlement.findMany({
      where: { customerId },
      select: {
        id: true,
        amount: true,
        direction: true,
        reason: true,
        settlementNumber: true,
        createdAt: true,
        status: true,
        companyId: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    typeof treasuryTxFinder === "function"
      ? treasuryTxFinder({
          where: {
            customerId,
            partyType: "CUSTOMER",
            status: "POSTED",
            settlementId: null,
          },
          select: {
            id: true,
            voucherNumber: true,
            voucherType: true,
            amount: true,
            transactionDate: true,
            createdAt: true,
            description: true,
            reversedTransactionId: true,
            companyId: true,
          },
          orderBy: { createdAt: "asc" },
        })
      : Promise.resolve([]),
  ]);

  interface Movement extends StatementRow {
    sort: number;
  }

  const moves: Movement[] = [];

  for (const o of salesOrders) {
    // Every saved invoice already moved the customer's debt at creation
    // (the sales form has no confirm step) and is always stored as CONFIRMED.
    // Only cancelled orders are excluded.
    const cash = o.paymentMethod === "CASH";
    const debit = o.total;
    const credit = cash ? o.total : 0;
    const companyId = o.companyId ?? null;
    moves.push({
      id: o.id,
      type: "SALE",
      date: o.createdAt.toISOString(),
      ref: o.id,
      description: o.notes,
      debit,
      credit,
      amount: debit - credit,
      balance: 0,
      sort: o.createdAt.getTime(),
      finalized: o.status !== "CANCELLED",
      companyId,
    });

    // Trade-in value (قيمة الاستبدال) covers part of the invoice, so it is
    // shown as an explicit credit. On cash invoices the value is offset by an
    // equal debit so the row is visible without moving the balance.
    const tradeIn = Number(o.tradeInTotal) || 0;
    if (tradeIn > 0) {
      moves.push({
        id: `${o.id}-tradein`,
        type: "TRADE_IN",
        date: o.createdAt.toISOString(),
        ref: o.id,
        description: "قيمة استبدال",
        debit: cash ? tradeIn : 0,
        credit: tradeIn,
        amount: cash ? 0 : -tradeIn,
        balance: 0,
        sort: o.createdAt.getTime() + 1,
        finalized: o.status !== "CANCELLED",
        companyId,
      });
    }
  }
  for (const p of payments) {
    moves.push({
      id: p.id,
      type: "PAYMENT",
      date: p.createdAt.toISOString(),
      ref: p.notes,
      description: p.notes,
      debit: 0,
      credit: p.amount,
      amount: -p.amount,
      balance: 0,
      sort: p.createdAt.getTime(),
      finalized: true,
      companyId: p.companyId ?? null,
    });
  }

  for (const r of returns) {
    moves.push({
      id: r.id,
      type: "RETURN",
      date: r.createdAt.toISOString(),
      ref: r.reason,
      description: r.reason,
      debit: 0,
      credit: r.total,
      amount: -r.total,
      balance: 0,
      sort: r.createdAt.getTime(),
      finalized: true,
      companyId: r.companyId ?? null,
    });
  }

  for (const s of settlements) {
    // ADDITION = money collected from the customer (reduces debt) => credit,
    // SUBTRACTION = money given to the customer (increases debt) => debit.
    const statusNote = s.status === "INITIAL" ? " (غير معتمدة)" : "";
    const subtract = s.direction === "SUBTRACTION";
    moves.push({
      id: s.id,
      type: "SETTLEMENT",
      date: s.createdAt.toISOString(),
      ref: s.settlementNumber,
      description: s.reason ? `${s.reason}${statusNote}` : statusNote.trim() || s.reason,
      debit: subtract ? s.amount : 0,
      credit: subtract ? 0 : s.amount,
      amount: subtract ? s.amount : -s.amount,
      balance: 0,
      sort: s.createdAt.getTime(),
      finalized: s.status === "VERIFIED",
      companyId: s.companyId ?? null,
    });
  }

  // Treasury cash disbursements paid directly to the customer (e.g. refunding
  // credit balances) increase remainingDebt without a CustomerPayment row.
  // Exclude any reversed original/counter pair so cancelled vouchers cancel out.
  const reversedCustomerTxIds = new Set(
    treasuryCustomerTxs
      .map((t) => t.reversedTransactionId)
      .filter((id): id is string => Boolean(id)),
  );
  for (const t of treasuryCustomerTxs) {
    if (t.voucherType !== "PAYMENT") continue;
    if (t.reversedTransactionId || reversedCustomerTxIds.has(t.id)) continue;
    const when = t.transactionDate ?? t.createdAt;
    moves.push({
      id: `treasury-${t.id}`,
      type: "SETTLEMENT",
      date: when.toISOString(),
      ref: t.voucherNumber,
      description: `صرف نقدية من الخزينة: ${t.description}`,
      debit: t.amount,
      credit: 0,
      amount: t.amount,
      balance: 0,
      sort: when.getTime(),
      finalized: true,
      companyId: t.companyId ?? null,
    });
  }

  // Sort chronologically; ties broken by created time.
  moves.sort((a, b) => a.sort - b.sort || a.date.localeCompare(b.date));

  // ---- Parts -------------------------------------------------------------
  // Each movement is counted under the company it was posted to. A payment that
  // named no company cannot be attributed to one afterwards, so it stays in its
  // own «بدون شركة» part where it is visible instead of quietly inflating a
  // company that never received it.
  const companyNames = await loadCompanyNames(moves.map((m) => m.companyId));
  const grouped = new Map<string, { companyId: string | null; rows: Movement[] }>();
  for (const move of moves) {
    const key = companyKey(move.companyId);
    const bucket = grouped.get(key) ?? { companyId: move.companyId, rows: [] };
    bucket.rows.push(move);
    grouped.set(key, bucket);
  }

  const parts: StatementPart[] = [];
  for (const [key, bucket] of grouped) {
    const finalized = bucket.rows.filter((row) => row.finalized);
    const closingBalance = round2(finalized.reduce((sum, row) => sum + row.amount, 0));
    parts.push({
      key,
      kind: bucket.companyId ? "COMPANY" : "UNASSIGNED",
      companyId: bucket.companyId,
      companyName: bucket.companyId ? companyNames.get(bucket.companyId) ?? null : null,
      rowCount: bucket.rows.length,
      totalBilled: round2(finalized.reduce((sum, row) => sum + row.debit, 0)),
      totalPaid: round2(finalized.reduce((sum, row) => sum + row.credit, 0)),
      closingBalance,
      creditBalance: round2(Math.max(0, -closingBalance)),
    });
  }
  // Stable order: companies by name, then the unassigned bucket last.
  parts.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "COMPANY" ? -1 : 1;
    return (a.companyName ?? "").localeCompare(b.companyName ?? "", "ar");
  });

  // ---- Selection ---------------------------------------------------------
  const requested = options.companyIds;
  const filtered = Array.isArray(requested) && requested.length > 0;
  const selectedKeys = filtered ? new Set(requested!.map((id) => companyKey(id ?? null))) : null;
  const visibleParts = filtered ? parts.filter((part) => selectedKeys!.has(part.key)) : parts;
  const visibleRows = filtered ? moves.filter((move) => selectedKeys!.has(companyKey(move.companyId))) : moves;

  // The authoritative debt figures live on the Customer record. The raw
  // movements are built up independently and may carry historical drift, so the
  // consolidated view seeds an opening balance that makes the running balance
  // reconcile EXACTLY to remainingDebt:
  //   openingBalance + Σ finalized movements = remainingDebt
  // That opening belongs to the account, not to any company, so a company view
  // starts from zero and shows only its own movements.
  const allFinalized = round2(moves.filter((move) => move.finalized).reduce((sum, move) => sum + move.amount, 0));
  const openingBalance = filtered ? 0 : round2(customer.remainingDebt - allFinalized);

  const rows: StatementRow[] = [];
  let balance = openingBalance;
  for (const move of visibleRows) {
    if (move.finalized) balance += move.amount;
    rows.push({
      id: move.id,
      type: move.type,
      date: move.date,
      ref: move.ref,
      description: move.description,
      debit: round2(move.debit),
      credit: round2(move.credit),
      amount: round2(move.amount),
      balance: round2(balance),
      finalized: move.finalized,
      companyId: move.companyId,
    });
  }

  const closingBalance = round2(balance);
  // The unallocated opening is what the parts cannot explain. It is derived from
  // the closing balance so the parts always add up to the consolidated statement
  // to the piastre, even when the stored debt drifted from the recorded rows.
  const unallocatedOpening = filtered
    ? round2(customer.remainingDebt - allFinalized)
    : round2(closingBalance - round2(visibleParts.reduce((sum, part) => sum + part.closingBalance, 0)));
  if (!filtered && unallocatedOpening !== 0) {
    parts.push({
      key: OPENING_PART_KEY,
      kind: "OPENING",
      companyId: null,
      companyName: null,
      rowCount: 0,
      totalBilled: 0,
      totalPaid: 0,
      closingBalance: unallocatedOpening,
      creditBalance: round2(Math.max(0, -unallocatedOpening)),
    });
  }

  return {
    customerId: customer.id,
    customerName: customer.name,
    companyName: customer.companyName,
    phone: customer.phone,
    rows,
    openingBalance,
    // Summaries are the sum of the parts on screen, so the header can never
    // contradict the table under it.
    totalBilled: round2(visibleParts.reduce((sum, part) => sum + part.totalBilled, 0)),
    totalPaid: round2(visibleParts.reduce((sum, part) => sum + part.totalPaid, 0)),
    // Money under the customer's account: what they paid beyond what they owe.
    creditBalance: round2(Math.max(0, -closingBalance)),
    closingBalance,
    parts,
    selectedPartKeys: visibleParts.map((part) => part.key),
    filtered,
    unallocatedOpening,
  };
}
