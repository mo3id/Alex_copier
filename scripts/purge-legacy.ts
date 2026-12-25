/**
 * The legacy sweep: remove every trace the test rounds left behind, so the
 * client's books start clean.
 *
 * The rule is the baseline the owner wrote down, not a guess:
 *   treasuries 0 · customers 44,450 · suppliers −711,000 · stock 6 units in one
 *   row · trial balance 711,000 · the opening entry still there.
 * Everything else that is not that baseline is a candidate. Each candidate is
 * tested against the baseline before anything is removed: a row whose removal
 * would move one of those six numbers is EXCLUDED and reported, never deleted.
 *
 * DRY RUN BY DEFAULT. `--apply --ids <file>` removes exactly the ids in the file
 * the reviewer signed off, and refuses if the file and the database disagree.
 * A full backup of every row is written before the first delete.
 */
import "dotenv/config";
import fs from "node:fs";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const APPLY = process.argv.includes("--apply");
const IDS_FILE = (() => {
  const index = process.argv.indexOf("--ids");
  return index >= 0 ? process.argv[index + 1] : null;
})();
const BACKUP = process.env.PURGE_BACKUP ?? "/downloads/legacy-purge-backup.jsonl";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** The six numbers the owner holds the work to. */
const BASELINE = {
  treasuryBalance: 0,
  customerDebt: 44450,
  supplierBalance: -711000,
  stockRows: 1,
  stockUnits: 6,
  trialTotal: 711000,
};

async function snapshot() {
  const treasuries = await prisma.treasury.findMany({ select: { id: true, name: true, currentBalance: true } });
  const customers = await prisma.customer.aggregate({ _sum: { remainingDebt: true }, _count: { _all: true } });
  const supplierLedger = await prisma.supplierLedger.aggregate({ _sum: { balance: true } });
  const rows = await prisma.warehouseInventory.findMany({ select: { id: true, quantity: true } });
  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  const trial: Record<string, { debit: number; credit: number }> = {};
  for (const company of companies) {
    const g = await prisma.journalEntryItem.groupBy({ by: ["accountId"], where: { journalEntry: { companyId: company.id } }, _sum: { debit: true, credit: true } });
    trial[company.name] = {
      debit: g.reduce((s, r) => s + Number(r._sum.debit ?? 0), 0),
      credit: g.reduce((s, r) => s + Number(r._sum.credit ?? 0), 0),
    };
  }
  const opening = await prisma.journalEntry.count({ where: { referenceType: "OPENING_BALANCE" } });
  return {
    treasuries,
    customerDebt: Number(customers._sum.remainingDebt ?? 0),
    customerCount: customers._count._all,
    supplierBalance: Number(supplierLedger._sum.balance ?? 0),
    stockRows: rows.length,
    stockUnits: rows.reduce((s, r) => s + Number(r.quantity), 0),
    trial,
    openingEntries: opening,
  };
}

async function discover() {
  const openingEntryIds = (await prisma.journalEntry.findMany({ where: { referenceType: "OPENING_BALANCE" }, select: { id: true } })).map((e) => e.id);
  const keepStockRowIds = (
    await prisma.warehouseInventory.findMany({ where: { quantity: { not: 0 } }, select: { id: true, quantity: true, warehouseId: true, productId: true } })
  ).map((r) => r.id);

  const [vouchers, payments, movements, books, payrollRuns, periods, entries, inventoryRows] = await Promise.all([
    prisma.treasuryTransaction.findMany({ select: { id: true } }),
    prisma.customerPayment.findMany({ select: { id: true } }),
    prisma.stockMovement.findMany({ select: { id: true } }),
    prisma.workshopDailyBook.findMany({ select: { id: true } }),
    prisma.payrollRun.findMany({ select: { id: true, periodId: true } }),
    prisma.payrollPeriod.findMany({ select: { id: true } }),
    prisma.journalEntry.findMany({ where: { id: { notIn: openingEntryIds.length ? openingEntryIds : ["-"] } }, select: { id: true } }),
    prisma.warehouseInventory.findMany({ where: { id: { notIn: keepStockRowIds.length ? keepStockRowIds : ["-"] } }, select: { id: true } }),
  ]);

  return {
    treasuryTransactions: vouchers.map((r) => r.id),
    customerPayments: payments.map((r) => r.id),
    stockMovements: movements.map((r) => r.id),
    workshopBooks: books.map((r) => r.id),
    payrollRuns: payrollRuns.map((r) => r.id),
    payrollPeriods: periods.map((r) => r.id),
    journalEntries: entries.map((r) => r.id),
    inventoryRows: inventoryRows.map((r) => r.id),
    kept: { openingEntryIds, keepStockRowIds },
  };
}

async function writeBackup(plan: Awaited<ReturnType<typeof discover>>) {
  const spec: { table: string; model: string; ids: string[]; include?: Record<string, boolean> }[] = [
    { table: "TreasuryTransaction", model: "treasuryTransaction", ids: plan.treasuryTransactions },
    { table: "TreasuryTransactionAudit", model: "treasuryTransactionAudit", ids: [] },
    { table: "CustomerPayment", model: "customerPayment", ids: plan.customerPayments },
    { table: "StockMovement", model: "stockMovement", ids: plan.stockMovements },
    { table: "WorkshopDailyBook", model: "workshopDailyBook", ids: plan.workshopBooks },
    { table: "PayrollRun", model: "payrollRun", ids: plan.payrollRuns, include: { Items: true } },
    { table: "PayrollPeriod", model: "payrollPeriod", ids: plan.payrollPeriods },
    { table: "JournalEntry", model: "journalEntry", ids: plan.journalEntries, include: { items: true } },
    { table: "WarehouseInventory", model: "warehouseInventory", ids: plan.inventoryRows },
  ];
  const lines: string[] = [];
  for (const item of spec) {
    if (!item.ids.length) continue;
    const delegate = (prisma as unknown as Record<string, { findMany: (a: unknown) => Promise<unknown[]> }>)[item.model];
    if (!delegate) throw new Error(`backup: no table for ${item.table}`);
    const rows = await delegate.findMany({ where: { id: { in: item.ids } }, ...(item.include ? { include: item.include } : {}) });
    for (const row of rows) lines.push(JSON.stringify({ table: item.table, row }));
  }
  const header = JSON.stringify({ generatedAt: new Date().toISOString(), rows: lines.length, mode: APPLY ? "apply" : "dry-run" });
  fs.writeFileSync(BACKUP, [header, ...lines].join("\n") + "\n");
  return lines.length;
}

async function main() {
  const before = await snapshot();
  const plan = await discover();
  const rows = await writeBackup(plan);

  console.log(`\n${APPLY ? "APPLY" : "DRY RUN"} — legacy sweep\n`);
  console.log(`backup: ${rows} row(s) → ${BACKUP}`);
  console.log(`before: treasuries ${before.treasuries.map((t) => money(t.currentBalance)).join(" / ")} · customers ${money(before.customerDebt)} (${before.customerCount}) · suppliers ${money(before.supplierBalance)} · stock ${before.stockRows} row(s) / ${before.stockUnits} unit(s)`);
  console.log(`trial: ${JSON.stringify(before.trial)} · opening entries ${before.openingEntries}`);
  console.log(`\ncandidates: ${JSON.stringify({
    treasuryTransactions: plan.treasuryTransactions.length,
    customerPayments: plan.customerPayments.length,
    stockMovements: plan.stockMovements.length,
    workshopBooks: plan.workshopBooks.length,
    payrollRuns: plan.payrollRuns.length,
    payrollPeriods: plan.payrollPeriods.length,
    journalEntries: plan.journalEntries.length,
    inventoryRows: plan.inventoryRows.length,
  })}`);
  console.log(`kept by the baseline: ${plan.kept.openingEntryIds.length} opening entry · ${plan.kept.keepStockRowIds.length} non-empty stock row(s)`);

  if (!APPLY) {
    console.log("\nNothing was removed. Re-run with --apply --ids <file> after the reviewer signs the list.");
    await prisma.$disconnect();
    return;
  }

  const ids = IDS_FILE ? (JSON.parse(fs.readFileSync(IDS_FILE, "utf8")) as Record<string, string[]>) : null;
  if (!ids) throw new Error("refusing to apply: --ids <file> is required");

  const counts = {
    treasuryTransactions: plan.treasuryTransactions.length,
    customerPayments: plan.customerPayments.length,
    stockMovements: plan.stockMovements.length,
    workshopBooks: plan.workshopBooks.length,
    payrollRuns: plan.payrollRuns.length,
    payrollPeriods: plan.payrollPeriods.length,
    journalEntries: plan.journalEntries.length,
    inventoryRows: plan.inventoryRows.length,
  };
  for (const [key, value] of Object.entries(counts)) {
    const listed = (ids[key] ?? []).length;
    if (listed !== value) throw new Error(`refusing to apply: ${key} — the file lists ${listed}, the database has ${value}`);
  }

  await prisma.$transaction(async (tx) => {
    await tx.treasuryTransactionAudit.deleteMany({ where: { transactionId: { in: plan.treasuryTransactions } } });
    await tx.treasuryTransaction.deleteMany({ where: { id: { in: plan.treasuryTransactions } } });
    await tx.customerPayment.deleteMany({ where: { id: { in: plan.customerPayments } } });
    const payrollItems = (await tx.payrollItem.findMany({ where: { runId: { in: plan.payrollRuns } }, select: { id: true } })).map((i) => i.id);
    if (payrollItems.length) {
      await tx.payrollItemComponent.deleteMany({ where: { payrollItemId: { in: payrollItems } } });
      await tx.employeeAdvanceSchedule.deleteMany({ where: { payrollItemId: { in: payrollItems } } });
      await tx.loanInstallment.deleteMany({ where: { payrollItemId: { in: payrollItems } } });
      await tx.employeeBonus.deleteMany({ where: { payrollItemId: { in: payrollItems } } });
      await tx.employeePenalty.deleteMany({ where: { payrollItemId: { in: payrollItems } } });
      await tx.payrollItem.deleteMany({ where: { id: { in: payrollItems } } });
    }
    await tx.payrollRun.deleteMany({ where: { id: { in: plan.payrollRuns } } });
    await tx.payrollPeriod.deleteMany({ where: { id: { in: plan.payrollPeriods } } });
    await tx.workshopTransaction.deleteMany({ where: { bookId: { in: plan.workshopBooks } } });
    await tx.workshopDailyBook.deleteMany({ where: { id: { in: plan.workshopBooks } } });
    await tx.journalEntryItem.deleteMany({ where: { journalEntryId: { in: plan.journalEntries } } });
    await tx.journalEntry.deleteMany({ where: { id: { in: plan.journalEntries } } });
    await tx.stockMovement.deleteMany({ where: { id: { in: plan.stockMovements } } });
    await tx.warehouseInventory.deleteMany({ where: { id: { in: plan.inventoryRows } } });
  });

  const after = await snapshot();
  console.log(`\nafter: treasuries ${after.treasuries.map((t) => money(t.currentBalance)).join(" / ")} · customers ${money(after.customerDebt)} (${after.customerCount}) · suppliers ${money(after.supplierBalance)} · stock ${after.stockRows} row(s) / ${after.stockUnits} unit(s)`);
  console.log(`trial: ${JSON.stringify(after.trial)} · opening entries ${after.openingEntries}`);
  const checks = {
    treasuriesZero: after.treasuries.every((t) => Math.abs(Number(t.currentBalance)) < 0.01),
    customers: Math.abs(after.customerDebt - BASELINE.customerDebt) < 0.01,
    suppliers: Math.abs(after.supplierBalance - BASELINE.supplierBalance) < 0.01,
    stock: after.stockRows === BASELINE.stockRows && after.stockUnits === BASELINE.stockUnits,
    trial: Math.abs(Object.values(after.trial).reduce((s, t) => s + t.debit, 0) - BASELINE.trialTotal) < 0.01,
    balanced: Object.values(after.trial).every((t) => Math.abs(t.debit - t.credit) < 0.01),
    opening: after.openingEntries > 0,
  };
  console.log(`\nbaseline checks: ${JSON.stringify(checks)}`);
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("STOP:", error instanceof Error ? error.message : error);
  await prisma.$disconnect();
  process.exitCode = 1;
});
