/**
 * Report: where a record has no company, so company-scoped roles cannot see it.
 *
 * Read-only. It prints counts and a few examples and writes nothing. The point
 * is to size the two gaps the round-13 work order named before any fill script
 * touches data:
 *
 *   - products with no company (item 8: a machine's company comes from its product)
 *   - customers with no ledger row (item 45: company membership lives on the ledger)
 *
 *   npx tsx scripts/report-company-gaps.ts
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const [products, companies, customers, ledgers, machines] = await Promise.all([
    prisma.product.count(),
    prisma.company.count(),
    prisma.customer.count(),
    prisma.customerLedger.count(),
    prisma.machine.count(),
  ]);
  console.log(`companies: ${companies}, products: ${products}, customers: ${customers}, ledger rows: ${ledgers}, machines: ${machines}`);

  // A product's company column is required, so this should be zero. If a raw
  // empty string ever got in, this finds it.
  const emptyProductCompany = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count FROM "Product" WHERE "companyId" IS NULL OR "companyId" = ''
  `;
  console.log(`products with no company: ${Number(emptyProductCompany[0]?.count ?? 0)}`);

  const perCompany = await prisma.product.groupBy({ by: ["companyId"], _count: { _all: true } });
  console.log(`products by company: ${perCompany.map((row) => `${row.companyId}:${row._count._all}`).join(", ") || "none"}`);

  const noLedger = await prisma.customer.count({ where: { ledgers: { none: {} } } });
  console.log(`customers with no ledger row: ${noLedger}`);

  const noProduct = await prisma.machine.count({ where: { productId: null } });
  console.log(`machines with no product (so no company through the product): ${noProduct}`);

  const noOwner = await prisma.machine.count({ where: { currentOwnerId: null } });
  console.log(`machines with no current owner: ${noOwner}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
