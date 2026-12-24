import { prisma } from "./prisma";
import { displayOrderReference } from "@/lib/order-reference";

export type {
  StatementRowType,
  StatementRow,
  StatementPartKind,
  StatementPart,
  CustomerStatement,
  StatementOptions,
} from "./statement-parts";
export { UNASSIGNED_PART_KEY, OPENING_PART_KEY } from "./statement-parts";

import type { CustomerStatement, StatementPart, StatementOptions, StatementRow } from "./statement-parts";
import { OPENING_PART_KEY, UNASSIGNED_PART_KEY } from "./statement-parts";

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

/** The company records behind the statement, for the printed header. */
async function loadCompanyRecords(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return [];
  const finder = prisma.company?.findMany;
  if (typeof finder !== "function") return [];
  return finder({
    where: { id: { in: unique } },
    select: {
      id: true, name: true, nameAr: true, address: true, phone: true, email: true,
      taxNumber: true, tradeRegister: true,
    },
  });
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
  const isEn = options.locale === "en";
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
        invoiceNumber: true,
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
      select: { id: true, total: true, createdAt: true, reason: true, status: true, companyId: true, returnNumber: true },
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
            // A contract collection is money the customer paid us for a
            // contract; it belongs on their statement next to the rest.
            partyType: { in: ["CUSTOMER", "MAINTENANCE_CONTRACT", "RENTAL"] },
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

  // Every reference an invoice can be named by, so a treasury receipt can be
  // matched back to the invoice it settled.
  const saleRefs = salesOrders.flatMap((o) => {
    const refs = [o.invoiceNumber, displayOrderReference(o.id, "SO"), `[${o.id}]`].filter(
      (ref): ref is string => Boolean(ref)
    );
    return refs.map((ref) => ({ ref, cash: o.paymentMethod === "CASH" }));
  });

  for (const o of salesOrders) {
    // Every saved invoice already moved the customer's debt at creation
    // (the sales form has no confirm step) and is always stored as CONFIRMED.
    // Only cancelled orders are excluded.
    const cash = o.paymentMethod === "CASH";
    const companyId = o.companyId ?? null;
    // An invoice is a debit and nothing else. It used to carry an equal credit
    // on a cash invoice so the row would not move the balance, which made every
    // cash invoice read as already settled on both sides — a lie to any reader.
    // The cash that paid it is its own credit row right below.
    // The invoice number is what the customer sees on paper; the generated
    // reference is only a fallback for invoices saved before numbering.
    const invoiceRef = o.invoiceNumber || displayOrderReference(o.id, "SO");
    moves.push({
      id: o.id,
      type: "SALE",
      date: o.createdAt.toISOString(),
      ref: invoiceRef,
      description: o.notes,
      debit: o.total,
      credit: 0,
      amount: o.total,
      balance: 0,
      sort: o.createdAt.getTime(),
      finalized: o.status !== "CANCELLED",
      companyId,
    });
    if (cash) {
      // The counter that took the money, named by the invoice it settled.
      moves.push({
        id: `${o.id}-cash`,
        type: "CASH_RECEIPT",
        date: o.createdAt.toISOString(),
        ref: invoiceRef,
        description: isEn ? "Cash collected with the invoice" : "تحصيل نقدي مع الفاتورة",
        debit: 0,
        credit: o.total,
        amount: -o.total,
        balance: 0,
        sort: o.createdAt.getTime() + 1,
        finalized: o.status !== "CANCELLED",
        companyId,
      });
    }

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
        description: isEn ? "Trade-in value" : "قيمة استبدال",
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
  // A collection against a contract is not a movement of the customer's
  // receivable, so it gets no line of its own: a zero-value «تحصيل عقد» row put
  // the same money on the statement twice and moved nothing. Its source is said
  // in the payment's own description instead, once, where the money is.
  const contractReceipts = (treasuryCustomerTxs as Array<Record<string, unknown>>)
    .filter((t) => t.voucherType === "RECEIPT" && Boolean(t.contractId) && !t.reversedTransactionId)
    .slice();
  const contractNoteFor = (amount: number): string | null => {
    const index = contractReceipts.findIndex((t) => Math.abs(Number(t.amount) - amount) < 0.01);
    if (index === -1) return null;
    const [receipt] = contractReceipts.splice(index, 1);
    const ref = String(receipt.voucherNumber ?? receipt.contractId ?? "");
    return isEn ? `Contract collection ${ref}` : `تحصيل عقد ${ref}`;
  };

  for (const p of payments) {
    const contractNote = contractNoteFor(Number(p.amount));
    const paymentDescription = contractNote
      ? `${p.notes ? `${p.notes} · ` : ""}${contractNote}`
      : p.notes;
    moves.push({
      id: p.id,
      type: "PAYMENT",
      date: p.createdAt.toISOString(),
      ref: p.notes,
      description: paymentDescription,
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
      // The document number, not the reason: a statement line the accountant
      // cannot trace to a document is a line he has to phone about.
      ref: r.returnNumber ?? r.reason,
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
    const statusNote = s.status === "INITIAL" ? (isEn ? " (not verified)" : " (غير معتمدة)") : "";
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
    // A contract collection is shown on its own line and does not move the
    // balance: the contract is billed outside the customer's receivable, so
    // counting it as a payment would push the statement away from 1100.
    if (t.voucherType === "RECEIPT") {
      if (t.reversedTransactionId || reversedCustomerTxIds.has(t.id)) continue;
      const when = t.transactionDate ?? t.createdAt;
      // A receipt that names one of this customer's invoices is that invoice's
      // money, not a contract collection. A cash invoice already shows the same
      // money on its own cash row, so only a credit invoice's receipt is new
      // money here; otherwise the amount would be counted twice.
      const named = saleRefs.find((ref) => (t.description ?? "").includes(ref.ref));
      if (named && !named.cash) {
        moves.push({
          id: `treasury-${t.id}`,
          type: "SALE_COLLECTION",
          date: when.toISOString(),
          ref: named.ref,
          description: t.description ?? (isEn ? "Invoice collection" : "تحصيل فاتورة"),
          debit: 0,
          credit: t.amount,
          amount: -t.amount,
          balance: 0,
          sort: when.getTime(),
          finalized: true,
          companyId: t.companyId ?? null,
        });
        continue;
      }
      if (named && named.cash) continue;
      // A receipt that names no invoice of this customer and is not tied to a
      // contract is the customer's own money, and the customer's payment row
      // already shows it. Printing it again as a zero-value «تحصيل عقد» line put
      // the same collection on the statement twice — once as nothing, once as
      // the payment — and told the reader a plain collection was a contract one.
      // No line at all: the source is named in the payment row that carries the
      // money (see contractNoteFor above).
      continue;
    }
    if (t.voucherType !== "PAYMENT") continue;
    if (t.reversedTransactionId || reversedCustomerTxIds.has(t.id)) continue;
    const when = t.transactionDate ?? t.createdAt;
    moves.push({
      id: `treasury-${t.id}`,
      type: "SETTLEMENT",
      date: when.toISOString(),
      ref: t.voucherNumber,
      description: isEn ? `Cash paid from the treasury: ${t.description}` : `صرف نقدية من الخزينة: ${t.description}`,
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
  const companyRecords = await loadCompanyRecords(moves.map((m) => m.companyId));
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
      // Billed is what the invoices charged, paid is what actually came in.
      // Credit notes, settlements and contract collections are adjustments:
      // they show in the table but must not inflate either headline, and a
      // receipt shown only for information (debit = credit) counts as neither.
      totalBilled: round2(
        finalized
          .filter((row) => row.type === "SALE" || row.type === "TRADE_IN")
          .reduce((sum, row) => sum + row.debit, 0)
      ),
      totalPaid: round2(
        finalized
          .filter((row) => row.type === "CASH_RECEIPT" || row.type === "PAYMENT" || row.type === "SALE_COLLECTION")
          .reduce((sum, row) => sum + row.credit, 0)
      ),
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
  // The statement is built from its own movements. An opening balance invented
  // to make the closing match the customer card would hide a real difference
  // behind a number nobody can trace; the difference is shown on its own line
  // instead, so a clean customer reads clean and a dirty one says so.
  // The account's opening figure is what the card says minus what the
  // movements prove, and it is printed as its own line — the same way the
  // supplier statement does it. Leaving it at zero made a customer who has an
  // opening balance and no movements print a phantom
  // «فرق بين الكشف ورصيد بطاقة العميل» of the whole balance.
  const movementTotal = round2(
    visibleRows.filter((move) => move.finalized).reduce((sum, move) => sum + move.amount, 0),
  );
  // Only a statement with no movements at all needs the account's own opening
  // figure: there is nothing to reconcile it against, and printing a customer
  // who simply carries a balance as a «فرق بين الكشف ورصيد بطاقة العميل» is a
  // phantom difference. As soon as there are movements the statement keeps its
  // own arithmetic and any drift is shown on its own line, as before.
  const openingBalance = !filtered && visibleRows.length === 0
    ? round2(Number(customer.remainingDebt ?? 0))
    : 0;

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
  // What the card says minus what the movements prove. Shown as one named line
  // when it is not zero; never folded into the rows.
  const cardDifference = round2(closingBalance - customer.remainingDebt);
  const unallocatedOpening = 0;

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
    cardBalance: round2(customer.remainingDebt),
    cardDifference,
    parts,
    selectedPartKeys: visibleParts.map((part) => part.key),
    filtered,
    unallocatedOpening,
    companies: companyRecords,
  };
}
