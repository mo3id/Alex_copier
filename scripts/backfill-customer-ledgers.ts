/**
 * Backfill: give every customer a ledger row per company they actually trade in.
 *
 * A customer's company membership lives on `CustomerLedger`, so a customer whose
 * rows were created before that table existed is invisible to every
 * company-scoped role (item 45): the record is in the database, the list stays
 * empty. This script derives the missing rows from the customer's own orders.
 *
 * The balance it writes is the same arithmetic the app keeps:
 *   balance = sum(order.total - order.paidAmount) over the company's orders
 * which is what a sale adds to the ledger and what each payment takes back out.
 *
 * DRY RUN BY DEFAULT. It prints every row it would create and writes nothing.
 * Pass --apply to write. Rows are only ever created: no existing ledger row is
 * read for update and nothing is deleted.
 *
 *   npx tsx scripts/backfill-customer-ledgers.ts
 *   npx tsx scripts/backfill-customer-ledgers.ts --apply
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const APPLY = process.argv.includes("--apply");

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const customersBefore = await prisma.customer.count();
  const ledgersBefore = await prisma.customerLedger.count();

  // Customers with no ledger row at all: the ones the company-scoped roles
  // cannot see.
  const orphans = await prisma.customer.findMany({
    where: { ledgers: { none: {} } },
    select: { id: true, name: true },
    orderBy: { createdAt: "asc" },
  });

  console.log(`customers: ${customersBefore}, ledger rows: ${ledgersBefore}`);
  console.log(`${orphans.length} customer(s) with no ledger row.`);

  const proposed: { customerId: string; companyId: string; balance: number; name: string }[] = [];
  let noOrders = 0;

  for (const customer of orphans) {
    const orders = await prisma.salesOrder.findMany({
      where: { customerId: customer.id },
      select: { companyId: true, total: true, paidAmount: true },
    });
    if (!orders.length) {
      noOrders += 1;
      continue;
    }
    const byCompany = new Map<string, number>();
    for (const order of orders) {
      const outstanding = Number(order.total) - Number(order.paidAmount);
      byCompany.set(order.companyId, (byCompany.get(order.companyId) ?? 0) + outstanding);
    }
    for (const [companyId, balance] of byCompany) {
      proposed.push({ customerId: customer.id, companyId, balance, name: customer.name });
    }
  }

  console.log(`${proposed.length} ledger row(s) to create across ${new Set(proposed.map((p) => p.customerId)).size} customer(s).`);
  console.log(`${noOrders} customer(s) have no orders, so there is no company to derive: they stay as they are.`);

  for (const row of proposed.slice(0, 50)) {
    console.log(`  ${row.name} -> company ${row.companyId}: balance ${row.balance}`);
  }
  if (proposed.length > 50) console.log(`  ... and ${proposed.length - 50} more`);

  if (APPLY) {
    let created = 0;
    for (const row of proposed) {
      await prisma.customerLedger.create({
        data: { customerId: row.customerId, companyId: row.companyId, balance: row.balance },
      });
      created += 1;
    }
    const ledgersAfter = await prisma.customerLedger.count();
    const orphansAfter = await prisma.customer.count({ where: { ledgers: { none: {} } } });
    console.log(`created ${created} ledger row(s). ledger rows: ${ledgersBefore} -> ${ledgersAfter}. customers with no ledger: ${orphans.length} -> ${orphansAfter}.`);
  } else {
    console.log("Dry run. Re-run with --apply to write.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
