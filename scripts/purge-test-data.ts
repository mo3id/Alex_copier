/**
 * End-of-night purge: remove every trace of the QA test data.
 *
 * The books must read as the real client expects them the morning after:
 * opening balances, the real customers, suppliers, products and staff, and
 * nothing else. This script finds what the testing wrote, lists it, removes it,
 * and then proves the books are back where they started.
 *
 * DRY RUN BY DEFAULT. `--apply` removes exactly the rows it listed. Nothing runs
 * against production without the owner's go-ahead on the dry-run report.
 *
 * What counts as test data here:
 *  - records the tests labelled «تيست» (customers, suppliers, products,
 *    purchases, sales, expenses, customer payments, treasury vouchers);
 *  - the reversal voucher pairs those deletes and reproductions produced;
 *  - the workshop day carrying the two test movements, and the movements;
 *  - the orphan inter-company entry and the correcting entry posted for it.
 *
 * It removes children before parents and keeps the real data untouched: the
 * opening-balance entries, the 15 opening lines, the 7 real customers, the 8
 * real suppliers, the 516 products and the 40 employees are never candidates.
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const APPLY = process.argv.includes("--apply");
const TEST = "تيست";
const ORPHAN_ENTRY = "JE-IC-MY1RFXX6D9CZFM-1";
const ORPHAN_REVERSAL = "INTERCOMPANY_ORPHAN_REVERSAL";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/** The five checks the owner reads before the client does. */
async function verify() {
  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  const trial = [];
  for (const company of companies) {
    const rows = await prisma.journalEntryItem.groupBy({
      by: ["accountId"],
      where: { journalEntry: { companyId: company.id } },
      _sum: { debit: true, credit: true },
    });
    const debit = rows.reduce((sum, row) => sum + Number(row._sum.debit ?? 0), 0);
    const credit = rows.reduce((sum, row) => sum + Number(row._sum.credit ?? 0), 0);
    trial.push({ company: company.name, debit: Math.round(debit * 100) / 100, credit: Math.round(credit * 100) / 100, balanced: Math.abs(debit - credit) < 0.01 });
  }

  const [customerDebt, supplierLedger, treasuries, journalCount, openingEntries] = await Promise.all([
    prisma.customer.aggregate({ _sum: { remainingDebt: true }, _count: { _all: true } }),
    prisma.supplierLedger.aggregate({ _sum: { balance: true } }),
    prisma.treasury.findMany({ select: { name: true, currentBalance: true } }),
    prisma.journalEntry.count(),
    prisma.journalEntry.count({ where: { referenceType: { in: ["OPENING_BALANCE", "OpeningBalance", "opening_balance"] } } }),
  ]);

  return {
    trial,
    customers: { total: Math.round(Number(customerDebt._sum.remainingDebt ?? 0) * 100) / 100, count: customerDebt._count._all },
    suppliers: Math.round(Number(supplierLedger._sum.balance ?? 0) * 100) / 100,
    treasuries: treasuries.map((t) => ({ name: t.name, balance: Math.round(Number(t.currentBalance ?? 0) * 100) / 100 })),
    journal: { entries: journalCount, openingEntries },
  };
}

async function discover() {
  const workshopBook = await prisma.workshopDailyBook.findFirst({
    where: { status: "OPEN", bookDate: { gte: new Date("2026-12-23T22:00:00Z"), lt: new Date("2026-12-24T22:00:00Z") } },
    include: { transactions: true },
  });

  // A payroll run the tester created: never locked and never paid out, and
  // either labelled «تيست» or sitting in the test month. A run that moved cash
  // is never in this list — a payout leaves the treasury, and erasing the sheet
  // would leave the money without a document.
  const payrollRuns = await prisma.payrollRun.findMany({
    where: {
      disbursedAt: null,
      status: { in: ["DRAFT", "CALCULATED", "APPROVED"] },
      OR: [
        { notes: { contains: TEST } },
        { Period: { month: 12, year: 2026 } },
      ],
    },
    select: {
      id: true,
      status: true,
      scopeKey: true,
      totalNet: true,
      journalEntryId: true,
      companyId: true,
      Period: { select: { id: true, month: true, year: true } },
      Items: { select: { id: true } },
    },
  });

  const [customers, suppliers, products, orders, purchases, expenses, payments, vouchers, orphan] = await Promise.all([
    prisma.customer.findMany({ where: { OR: [{ name: { contains: TEST } }, { companyName: { contains: TEST } }] }, select: { id: true, name: true, remainingDebt: true } }),
    prisma.supplier.findMany({ where: { name: { contains: TEST } }, select: { id: true, name: true } }),
    prisma.product.findMany({ where: { name: { contains: TEST } }, select: { id: true, name: true } }),
    prisma.salesOrder.findMany({ where: { OR: [{ notes: { contains: TEST } }, { customer: { name: { contains: TEST } } }] }, select: { id: true, invoiceNumber: true, total: true } }),
    prisma.purchaseOrder.findMany({ where: { OR: [{ notes: { contains: TEST } }, { supplier: { name: { contains: TEST } } }] }, select: { id: true, invoiceNumber: true, total: true } }),
    prisma.expense.findMany({ where: { OR: [{ description: { contains: TEST } }, { category: { contains: TEST } }] }, select: { id: true, description: true, amount: true } }),
    prisma.customerPayment.findMany({ where: { notes: { contains: TEST } }, select: { id: true, amount: true, notes: true } }),
    prisma.treasuryTransaction.findMany({
      where: { OR: [{ description: { contains: TEST } }, { description: { contains: "حذف الفاتورة" } }] },
      select: { id: true, voucherNumber: true, amount: true, direction: true, description: true, reversedTransactionId: true, isDeleted: true },
    }),
    prisma.journalEntry.findMany({
      where: { OR: [{ entryNumber: ORPHAN_ENTRY }, { referenceType: ORPHAN_REVERSAL }] },
      select: { id: true, entryNumber: true, referenceType: true, description: true },
    }),
  ]);

  // A reversal voucher only exists to undo a voucher. When the voucher it
  // reverses is gone, or is itself part of this purge, the reversal is a test
  // footprint that would otherwise sit in the list pointing at nothing.
  const reversalCandidates = await prisma.treasuryTransaction.findMany({
    where: { reversedTransactionId: { not: null } },
    select: {
      id: true,
      voucherNumber: true,
      amount: true,
      direction: true,
      description: true,
      reversedTransactionId: true,
      isDeleted: true,
      company: { select: { name: true } },
    },
  });
  const knownIds = new Set(vouchers.map((v) => v.id));
  const existingTargets = new Set(
    (
      await prisma.treasuryTransaction.findMany({
        where: { id: { in: reversalCandidates.map((r) => r.reversedTransactionId!).filter(Boolean) } },
        select: { id: true },
      })
    ).map((r) => r.id),
  );
  const candidates = reversalCandidates.filter(
    (r) => !knownIds.has(r.id) && (!existingTargets.has(r.reversedTransactionId!) || knownIds.has(r.reversedTransactionId!)),
  );
  // A reversal that names an invoice still in the system is real bookkeeping:
  // the document is alive, so its reversal is part of its history, not a
  // leftover. Only a reversal whose document is gone is a footprint.
  const namedDocAlive = async (description: string) => {
    const numbers = description.match(/(?:SO|PO)-\d{4}-\d+/g) ?? [];
    for (const number of numbers) {
      const [so, po] = await Promise.all([
        prisma.salesOrder.findFirst({ where: { invoiceNumber: number }, select: { id: true } }),
        prisma.purchaseOrder.findFirst({ where: { invoiceNumber: number }, select: { id: true } }),
      ]);
      if (so || po) return true;
    }
    return false;
  };
  // Held back by the owner until the database reviewer answers: this voucher is
  // the one that closes the treasury balance in the books, so it is not removed
  // on an inference about a missing source.
  // Held back by the owner until the database reviewer answers: this number is
  // the voucher that closes the treasury balance in the books, so it is not
  // removed on an inference about a missing source — in any company.
  const HELD_BACK: { voucherNumber: string; reason: string }[] = [
    { voucherNumber: "PAY-2026-0006", reason: "مراجعة الداتابيز لم تقرر بعد — بيقفل رصيد الخزينة في الدفاتر" },
  ];
  const heldBack = candidates.filter((r) => HELD_BACK.some((h) => h.voucherNumber === r.voucherNumber));
  const orphanReversals: typeof candidates = [];
  for (const r of candidates) {
    if (heldBack.includes(r)) continue;
    if (await namedDocAlive(r.description)) continue;
    orphanReversals.push(r);
  }
  for (const r of orphanReversals) vouchers.push({ ...r });

  // Journal entries that belong to the test documents: the ones written with
  // «تيست» in the description, and every entry (and reversal) pointing at a test
  // record. Without these the trial balance keeps the test effects even after
  // the documents are gone.
  const testIds = [
    ...orders.map((r) => r.id),
    ...purchases.map((r) => r.id),
    ...expenses.map((r) => r.id),
    ...payments.map((r) => r.id),
    ...vouchers.map((r) => r.id),
    ...customers.map((r) => r.id),
    ...suppliers.map((r) => r.id),
    ...(workshopBook ? [workshopBook.id] : []),
    ...payrollRuns.map((r) => r.id),
  ];
  // The owner holds a number back; it leaves the list even when an older rule
  // already matched it by description.
  const HELD_NUMBERS = ["PAY-2026-0006"];
  const heldFromBase = vouchers.filter((v) => HELD_NUMBERS.includes(v.voucherNumber));
  for (const v of heldFromBase) {
    const index = vouchers.indexOf(v);
    if (index >= 0) vouchers.splice(index, 1);
  }

  // A voucher and the voucher that reverses it are one unit: removing half a
  // pair moves money that never moved. And no treasury may end up somewhere
  // else than it is now — the boxes stand at zero and must stay there. Both
  // rules are enforced here, not assumed, so the apply path cannot take a list
  // that only looked right by number.
  const allVouchers = await prisma.treasuryTransaction.findMany({
    select: {
      id: true, voucherNumber: true, treasuryId: true, direction: true, amount: true, status: true,
      isDeleted: true, description: true, reversedTransactionId: true,
      treasury: { select: { name: true } },
      company: { select: { name: true } },
    },
  });
  const voucherById = new Map(allVouchers.map((v) => [v.id, v]));
  const voucherSign = (v: { direction: string; amount: number }) => (v.direction === "IN" ? 1 : -1) * Number(v.amount);
  const boxKey = (v: { treasuryId: string }) => v.treasuryId;
  const candidateIds = new Set(vouchers.map((v) => v.id));
  const excludedVouchers: { id: string; voucherNumber: string; company: string; reason: string }[] = [];

  const partnerOf = (v: (typeof allVouchers)[number]) =>
    v.reversedTransactionId ?? allVouchers.find((other) => other.reversedTransactionId === v.id)?.id ?? null;

  const wholePairs: typeof vouchers = [];
  for (const v of vouchers) {
    const full = voucherById.get(v.id);
    if (!full) continue;
    // A row already deleted moves no money, so half of it is not half a movement.
    if (full.isDeleted) {
      wholePairs.push(v);
      continue;
    }
    const partner = partnerOf(full);
    if (partner && candidateIds.has(partner)) {
      wholePairs.push(v);
      continue;
    }
    excludedVouchers.push({
      id: v.id,
      voucherNumber: full.voucherNumber,
      company: full.company?.name ?? "—",
      reason: "سند ساري وعكسه مش في القايمة — حذفه لوحده بيغيّر رصيد الخزينة",
    });
  }

  const balanceOf = (rows: typeof allVouchers) => {
    const map = new Map<string, number>();
    for (const v of rows) {
      const key = boxKey(v);
      map.set(key, (map.get(key) ?? 0) + (v.isDeleted ? 0 : voucherSign(v)));
    }
    return map;
  };
  const balancesBefore = balanceOf(allVouchers);
  const removedSet = new Set(wholePairs.filter((v) => !voucherById.get(v.id)?.isDeleted).map((v) => v.id));
  const settled = wholePairs.filter((v) => {
    const full = voucherById.get(v.id);
    if (!full || full.isDeleted || !removedSet.has(v.id)) return true;
    const before = balancesBefore.get(boxKey(full)) ?? 0;
    const after = before - voucherSign(full);
    if (Math.abs(after) < 0.01) return true;
    excludedVouchers.push({
      id: v.id,
      voucherNumber: full.voucherNumber,
      company: full.company?.name ?? "—",
      reason: `حذفه بيخلّي الخزينة «${full.treasury.name}» على ${money(after)} بدل ${money(before)}`,
    });
    return false;
  });

  vouchers.length = 0;
  vouchers.push(...settled);

  // The list the owner reads is by id, with the number beside it for a human.
  // A number is not a key: it repeats across companies, and a list keyed by
  // number reads as a different set of rows than the one that will be deleted.
  const voucherDetails = settled.map((v) => {
    const full = voucherById.get(v.id)!;
    return {
      id: full.id,
      voucherNumber: full.voucherNumber,
      companyId: full.companyId ?? null,
      company: full.company?.name ?? null,
      treasuryId: full.treasuryId,
      treasury: full.treasury.name,
      direction: full.direction,
      amount: Number(full.amount),
      status: full.status,
      isDeleted: full.isDeleted,
      reversedTransactionId: full.reversedTransactionId ?? null,
      description: full.description,
    };
  });

  const balancesAfter = balanceOf(allVouchers.filter((v) => !removedSet.has(v.id)));

  const journal = await prisma.journalEntry.findMany({
    where: {
      OR: [
        { description: { contains: TEST } },
        ...(testIds.length ? [{ referenceId: { in: testIds } }] : []),
      ],
    },
    select: { id: true, entryNumber: true, referenceType: true, referenceId: true, description: true },
  });

  // Journal pairs left behind by the test rounds: a document created and
  // deleted inside tonight's test window leaves its entry and the reversal that
  // cancelled it. The document is gone, so the search above cannot see it, and
  // the pair nets to zero — that is what makes it safe to remove with the rest.
  const WINDOW_START = new Date("2026-12-24T16:00:00Z"); // 18:00 EET
  const WINDOW_END = new Date("2026-12-24T19:00:00Z"); // 21:00 EET
  const windowEntries = await prisma.journalEntry.findMany({
    where: { createdAt: { gte: WINDOW_START, lte: WINDOW_END }, referenceId: { not: null } },
    include: { items: { select: { accountId: true, debit: true, credit: true } } },
  });
  const groups = new Map<string, typeof windowEntries>();
  for (const entry of windowEntries) {
    const key = `${entry.companyId ?? "-"}|${entry.referenceId}`;
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }

  const documentExists = async (referenceType: string | null, referenceId: string): Promise<boolean | null> => {
    if (!referenceType) return null;
    if (referenceType.startsWith("SALES_ORDER")) {
      return Boolean(await prisma.salesOrder.findUnique({ where: { id: referenceId }, select: { id: true } }));
    }
    if (referenceType.startsWith("PurchaseOrder")) {
      return Boolean(await prisma.purchaseOrder.findUnique({ where: { id: referenceId }, select: { id: true } }));
    }
    if (referenceType.startsWith("EXPENSE_VOUCHER") || referenceType.startsWith("TREASURY_TX")) {
      return Boolean(await prisma.treasuryTransaction.findUnique({ where: { id: referenceId }, select: { id: true } }));
    }
    if (referenceType.startsWith("SETTLEMENT")) {
      return Boolean(await prisma.settlement.findUnique({ where: { id: referenceId }, select: { id: true } }));
    }
    // A type this script does not know is not something it removes.
    return null;
  };

  const orphanPairs: { id: string; entryNumber: string; referenceType: string | null; referenceId: string; companyId: string | null; amount: number; createdAt: Date }[] = [];
  for (const [key, list] of groups) {
    const referenceId = list[0].referenceId as string;
    const net = new Map<string, number>();
    for (const entry of list) {
      for (const line of entry.items) {
        const amount = (Number(line.debit) || 0) - (Number(line.credit) || 0);
        net.set(line.accountId, Math.round(((net.get(line.accountId) ?? 0) + amount) * 100) / 100);
      }
    }
    const cancels = [...net.values()].every((value) => Math.abs(value) < 0.01);
    if (!cancels) continue;
    const exists = await documentExists(list[0].referenceType, referenceId);
    if (exists !== false) continue;
    for (const entry of list) {
      orphanPairs.push({
        id: entry.id,
        entryNumber: entry.entryNumber ?? entry.id,
        referenceType: entry.referenceType,
        referenceId,
        companyId: entry.companyId,
        amount: entry.items.reduce((sum, line) => sum + (Number(line.debit) || 0), 0),
        createdAt: entry.createdAt,
      });
    }
  }

  // A stock row left at exactly zero by a test document is the document's own
  // footprint, not history. The product rule forbids deleting a row that has
  // movements, so the row goes with its movements — movements first, then the
  // row — and only when every one of those movements belongs to this test data.
  const zeroRows = await prisma.warehouseInventory.findMany({
    where: { quantity: 0 },
    select: { id: true, warehouseId: true, productId: true, warehouse: { select: { name: true } }, product: { select: { name: true } } },
  });
  const zeroStock: { id: string; warehouseId: string; productId: string; label: string; movementIds: string[] }[] = [];
  for (const row of zeroRows) {
    const movements = await prisma.stockMovement.findMany({
      where: { warehouseId: row.warehouseId, productId: row.productId },
      select: { id: true, notes: true, referenceId: true },
    });
    // A movement belongs to this test data when its note says so, when it points
    // at a test document, or when the document it points at no longer exists —
    // a test round that deleted its own invoice leaves exactly that.
    const refs = movements.map((m) => m.referenceId).filter((id): id is string => Boolean(id));
    const liveRefs = new Set<string>();
    if (refs.length) {
      const [so, po, ttx, st, rt] = await Promise.all([
        prisma.salesOrder.findMany({ where: { id: { in: refs } }, select: { id: true } }),
        prisma.purchaseOrder.findMany({ where: { id: { in: refs } }, select: { id: true } }),
        prisma.treasuryTransaction.findMany({ where: { id: { in: refs } }, select: { id: true } }),
        prisma.settlement.findMany({ where: { id: { in: refs } }, select: { id: true } }),
        prisma.returnTransaction.findMany({ where: { id: { in: refs } }, select: { id: true } }),
      ]);
      for (const row of [...so, ...po, ...ttx, ...st, ...rt]) liveRefs.add(row.id);
    }
    const allTest = movements.every(
      (m) =>
        (m.notes ?? "").includes(TEST) ||
        (m.notes ?? "").includes("داخلي") ||
        (m.referenceId ? testIds.includes(m.referenceId) || !liveRefs.has(m.referenceId) : true),
    );
    if (!allTest) continue;
    // The opening balances are the owner's own records: a row that any opening
    // movement touches is never a test footprint, whatever else its history says.
    // Only a movement that still points at a live document counts as an opening
    // balance: a test round that wrote «رصيد افتتاحي» on its own note and then
    // deleted its document is test footprint, not the owner's records.
    const touchesOpening = movements.some(
      (m) =>
        /افتتاح/.test(m.notes ?? "") &&
        !/تيست/.test(m.notes ?? "") &&
        (!m.referenceId || liveRefs.has(m.referenceId)),
    );
    if (touchesOpening) continue;
    zeroStock.push({
      id: row.id,
      warehouseId: row.warehouseId,
      productId: row.productId,
      label: `${row.product?.name ?? row.productId} في ${row.warehouse?.name ?? row.warehouseId}`,
      movementIds: movements.map((m) => m.id),
    });
  }

  return { voucherDetails, excludedVouchers, balancesBefore, balancesAfter, heldBack: [...heldBack, ...heldFromBase], workshopBook, customers, suppliers, products, orders, purchases, expenses, payments, vouchers, orphan, journal, orphanPairs, payrollRuns, zeroStock };
}

/**
 * Every row this purge will remove, with all of its columns, one JSON object per
 * line, so the data can be restored from the file alone. Written before any
 * delete runs; the apply path refuses to continue when it cannot be written.
 */
async function writeBackup(found: Awaited<ReturnType<typeof discover>>, path: string) {
  const journalIds = [...new Set([...found.journal.map((j) => j.id), ...found.orphan.map((o) => o.id), ...found.orphanPairs.map((o) => o.id)])];
  const spec: { table: string; model: string; ids: string[]; include?: Record<string, boolean> }[] = [
    { table: "WorkshopDailyBook", model: "workshopDailyBook", ids: found.workshopBook ? [found.workshopBook.id] : [] },
    { table: "WorkshopTransaction", model: "workshopTransaction", ids: found.workshopBook?.transactions.map((t) => t.id) ?? [] },
    { table: "Customer", model: "customer", ids: found.customers.map((r) => r.id) },
    { table: "Supplier", model: "supplier", ids: found.suppliers.map((r) => r.id) },
    { table: "Product", model: "product", ids: found.products.map((r) => r.id) },
    { table: "SalesOrder", model: "salesOrder", ids: found.orders.map((r) => r.id), include: { items: true } },
    { table: "PurchaseOrder", model: "purchaseOrder", ids: found.purchases.map((r) => r.id), include: { items: true } },
    { table: "Expense", model: "expense", ids: found.expenses.map((r) => r.id) },
    { table: "CustomerPayment", model: "customerPayment", ids: found.payments.map((r) => r.id) },
    { table: "TreasuryTransaction", model: "treasuryTransaction", ids: found.vouchers.map((r) => r.id) },
    { table: "JournalEntry", model: "journalEntry", ids: journalIds, include: { items: true } },
    { table: "PayrollRun", model: "payrollRun", ids: found.payrollRuns.map((r) => r.id), include: { Items: true } },
    { table: "WarehouseInventory", model: "warehouseInventory", ids: found.zeroStock.map((r) => r.id) },
    { table: "StockMovement", model: "stockMovement", ids: [...new Set(found.zeroStock.flatMap((r) => r.movementIds))] },
  ];
  const lines: string[] = [];
  let rows = 0;
  for (const item of spec) {
    if (!item.ids.length) continue;
    const delegate = (prisma as unknown as Record<string, { findMany: (args: unknown) => Promise<unknown[]> }>)[item.model];
    if (!delegate) throw new Error(`backup: no such table for ${item.table} (${item.model})`);
    const data = await delegate.findMany({ where: { id: { in: item.ids } }, ...(item.include ? { include: item.include } : {}) });
    for (const row of data) {
      lines.push(JSON.stringify({ table: item.table, row }));
      rows += 1;
    }
  }
  const header = JSON.stringify({ generatedAt: new Date().toISOString(), mode: APPLY ? "apply" : "dry-run", rows, note: "one row per line: {table, row} — full columns, restore-ready" });
  const fs = await import("node:fs");
  fs.writeFileSync(path, [header, ...lines].join("\n") + "\n");
  console.log(`\nbackup: ${rows} row(s) in ${path}`);
  return rows;
}

async function main() {
  const found = await discover();
  const before = await verify();

  console.log(`\n${APPLY ? "APPLY" : "DRY RUN"} — purge of the QA test data\n`);
  console.log(`workshop day ${found.workshopBook?.id ?? "—"} (${found.workshopBook?.transactions.length ?? 0} movement(s))`);
  for (const tx of found.workshopBook?.transactions ?? []) {
    console.log(`   movement ${tx.id} ${money(Number(tx.amount))} ${tx.status}`);
  }
  const line = (label: string, rows: { toString(): string }[]) => {
    console.log(`${label}: ${rows.length}`);
    for (const row of rows) console.log(`   ${row.toString()}`);
  };
  line("customers «تيست»", found.customers.map((r) => `${r.id} ${r.name} debt ${money(Number(r.remainingDebt))}`));
  line("suppliers «تيست»", found.suppliers.map((r) => `${r.id} ${r.name}`));
  line("products «تيست»", found.products.map((r) => `${r.id} ${r.name}`));
  line("sales orders", found.orders.map((r) => `${r.id} ${r.invoiceNumber ?? "—"} ${money(Number(r.total))}`));
  line("purchase orders", found.purchases.map((r) => `${r.id} ${r.invoiceNumber ?? "—"} ${money(Number(r.total))}`));
  line("expenses", found.expenses.map((r) => `${r.id} ${r.description} ${money(Number(r.amount))}`));
  line("customer payments", found.payments.map((r) => `${r.id} ${money(Number(r.amount))} ${r.notes ?? ""}`));
  line("treasury vouchers", found.vouchers.map((r) => `${r.voucherNumber} ${r.direction} ${money(Number(r.amount))} ${r.description}${r.reversedTransactionId ? " [عكس]" : ""}${r.isDeleted ? " [محذوف]" : ""}`));
  line("orphan reversal vouchers (their reversed voucher is gone or being purged)", found.vouchers.filter((r) => r.reversedTransactionId).map((r) => `${r.voucherNumber} ${r.description}`));
  line("held back by the owner — NOT removed", found.heldBack.map((r) => `${r.voucherNumber} ${r.company?.name ?? "—"} ${r.description}${"reason" in r ? ` (${r.reason})` : " (held by number)"}`));
  line("vouchers excluded by the pair / balance rule — NOT removed", found.excludedVouchers.map((r) => `${r.voucherNumber} ${r.company} — ${r.reason}`));
  line("treasury balances before → after", [...found.balancesBefore].map(([box, before]) => `${box} ${money(before)} → ${money(found.balancesAfter.get(box) ?? 0)}`));
  line("orphan entry + correction", found.orphan.map((r) => `${r.entryNumber} ${r.referenceType}`));
  line(
    "payroll runs (never locked, never paid)",
    found.payrollRuns.map(
      (r) => `${r.id} ${r.Period.month}/${r.Period.year} ${r.scopeKey} ${r.status} net ${money(Number(r.totalNet))} items ${r.Items.length}${r.journalEntryId ? " [قيد استحقاق]" : ""}`,
    ),
  );
  line(
    "stock rows at zero whose movements are all test",
    found.zeroStock.map((r) => `${r.id} ${r.label} — ${r.movementIds.length} movement(s)`),
  );
  line(
    "journal pairs whose document is gone (tonight's test window)",
    found.orphanPairs.map(
      (r) => `${r.entryNumber} ${r.createdAt.toISOString().slice(11, 16)} ${money(r.amount)} ${r.referenceType} ${r.referenceId} company ${r.companyId ?? "—"}`,
    ),
  );
  const journalIds = new Set([
    ...found.journal.map((j) => j.id),
    ...found.orphan.map((o) => o.id),
    ...found.orphanPairs.map((o) => o.id),
  ]);
  line("journal entries", [...journalIds].map((id) => id));

  const backupFile = process.env.PURGE_BACKUP_FILE ?? "/workspace/purge-backup.jsonl";
  const backupRows = await writeBackup(found, backupFile);
  if (APPLY && backupRows === 0) throw new Error("refusing to apply: the backup came out empty");

  // The exact list, in one file, so the owner can read every id before anything
  // is removed.
  const idsFile = process.env.PURGE_IDS_FILE ?? "/workspace/purge-ids.json";
  const ids = {
    generatedAt: new Date().toISOString(),
    mode: APPLY ? "apply" : "dry-run",
    zeroStockRows: found.zeroStock.map((r) => ({ inventoryRowId: r.id, label: r.label, warehouseId: r.warehouseId, productId: r.productId, movementIds: r.movementIds })),
    workshopBook: found.workshopBook?.id ?? null,
    workshopTransactions: found.workshopBook?.transactions.map((t) => t.id) ?? [],
    customers: found.customers.map((r) => r.id),
    suppliers: found.suppliers.map((r) => r.id),
    products: found.products.map((r) => r.id),
    salesOrders: found.orders.map((r) => r.id),
    purchaseOrders: found.purchases.map((r) => r.id),
    expenses: found.expenses.map((r) => r.id),
    customerPayments: found.payments.map((r) => r.id),
    treasuryVouchers: found.voucherDetails,
    journalEntries: [...new Set([...found.journal, ...found.orphan, ...found.orphanPairs].map((e) => e.id))],
    payrollRuns: found.payrollRuns.map((r) => r.id),
  };
  const fs = await import("node:fs");
  fs.writeFileSync(idsFile, JSON.stringify(ids, null, 1));
  console.log(`\nids written to ${idsFile}`);

  console.log("\n— verification it will print after the purge —");
  console.log(JSON.stringify(before, null, 1));

  if (!APPLY) {
    console.log("\nNothing was removed. Re-run with --apply after the owner approves this list.");
    return;
  }

  // Removal order: children first, then the documents they hang from.
  await prisma.$transaction(async (tx) => {
    const voucherIds = found.vouchers.map((v) => v.id);
    if (voucherIds.length) {
      await tx.treasuryTransactionAudit.deleteMany({ where: { transactionId: { in: voucherIds } } });
      await tx.treasuryTransaction.deleteMany({ where: { id: { in: voucherIds } } });
    }
    if (found.payments.length) {
      await tx.customerPayment.deleteMany({ where: { id: { in: found.payments.map((p) => p.id) } } });
    }
    if (found.expenses.length) {
      await tx.expense.deleteMany({ where: { id: { in: found.expenses.map((e) => e.id) } } });
    }
    if (found.orders.length) {
      const orderIds = found.orders.map((o) => o.id);
      await tx.salesOrderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
    if (found.purchases.length) {
      const purchaseIds = found.purchases.map((p) => p.id);
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: { in: purchaseIds } } });
      await tx.purchaseOrder.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (found.workshopBook) {
      await tx.workshopTransaction.deleteMany({ where: { bookId: found.workshopBook.id } });
      await tx.workshopDailyBook.delete({ where: { id: found.workshopBook.id } });
    }
    const journalIds = [
      ...new Set([
        ...found.journal.map((e) => e.id),
        ...found.orphan.map((e) => e.id),
        ...found.orphanPairs.map((e) => e.id),
      ]),
    ];
    if (journalIds.length) {
      // A cancelled payroll run leaves its items, the advances, loans, bonuses
      // and penalties it booked, and the accrual entry it posted. Children
      // first, then the run, then the period if it is left with no runs.
      const payrollRunIds = found.payrollRuns.map((r) => r.id);
      const payrollItemIds = found.payrollRuns.flatMap((r) => r.Items.map((i) => i.id));
      if (payrollItemIds.length) {
        await tx.payrollItemComponent.deleteMany({ where: { payrollItemId: { in: payrollItemIds } } });
        await tx.employeeAdvanceSchedule.deleteMany({ where: { payrollItemId: { in: payrollItemIds } } });
        await tx.loanInstallment.deleteMany({ where: { payrollItemId: { in: payrollItemIds } } });
        await tx.employeeBonus.deleteMany({ where: { payrollItemId: { in: payrollItemIds } } });
        await tx.employeePenalty.deleteMany({ where: { payrollItemId: { in: payrollItemIds } } });
        await tx.payrollItem.deleteMany({ where: { id: { in: payrollItemIds } } });
      }
      if (payrollRunIds.length) {
        await tx.payrollRun.deleteMany({ where: { id: { in: payrollRunIds } } });
        const periodIds = found.payrollRuns.map((r) => r.Period.id);
        const stillUsed = await tx.payrollRun.findMany({ where: { periodId: { in: periodIds } }, select: { periodId: true } });
        const used = new Set(stillUsed.map((r) => r.periodId));
        const unused = periodIds.filter((id) => !used.has(id));
        if (unused.length) await tx.payrollPeriod.deleteMany({ where: { id: { in: unused } } });
      }
      await tx.journalEntryItem.deleteMany({ where: { journalEntryId: { in: journalIds } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: journalIds } } });
    }
    if (found.customers.length) {
      const customerIds = found.customers.map((c) => c.id);
      await tx.customerLedger.deleteMany({ where: { customerId: { in: customerIds } } });
      await tx.customer.deleteMany({ where: { id: { in: customerIds } } });
    }
    if (found.suppliers.length) {
      const supplierIds = found.suppliers.map((s) => s.id);
      await tx.supplierLedger.deleteMany({ where: { supplierId: { in: supplierIds } } });
      await tx.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    }
    if (found.zeroStock.length) {
      // Movements first, then the row they belong to: the product rule refuses a
      // row that still has history, and these rows are pure test footprint.
      const movementIds = found.zeroStock.flatMap((r) => r.movementIds);
      if (movementIds.length) await tx.stockMovement.deleteMany({ where: { id: { in: movementIds } } });
      await tx.warehouseInventory.deleteMany({ where: { id: { in: found.zeroStock.map((r) => r.id) } } });
    }
    if (found.products.length) {
      await tx.product.deleteMany({ where: { id: { in: found.products.map((p) => p.id) } } });
    }
  });

  const after = await verify();
  console.log("\n— verification after the purge —");
  console.log(JSON.stringify(after, null, 1));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
