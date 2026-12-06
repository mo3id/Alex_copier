/**
 * Backfill: link old supplier payments on account to the purchase orders they
 * should have settled.
 *
 * Payments created before the allocation policy existed have no
 * `purchaseOrderId`, so the purchase orders they paid still show their full
 * remaining. This script replays the policy (oldest open order first) over
 * those payments, oldest payment first.
 *
 * DRY RUN BY DEFAULT. It prints what it would change and writes nothing.
 * Pass --apply to write. The work order forbids touching real data without the
 * owner's go-ahead, so --apply is his call, not the executor's.
 *
 *   npx tsx scripts/backfill-supplier-payment-allocation.ts
 *   npx tsx scripts/backfill-supplier-payment-allocation.ts --apply
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { allocationFor, paymentStatusAfter, pickOldestOpenOrder } from "../src/lib/supplier-payment-allocation";

const APPLY = process.argv.includes("--apply");

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const unlinked = await prisma.supplierPayment.findMany({
    where: { purchaseOrderId: null },
    orderBy: [{ paymentDate: "asc" }, { createdAt: "asc" }],
    select: { id: true, supplierId: true, companyId: true, amount: true, paymentDate: true },
  });

  console.log(`${unlinked.length} unlinked supplier payment(s).`);
  let linked = 0;
  let skipped = 0;

  for (const payment of unlinked) {
    const openOrders = await prisma.purchaseOrder.findMany({
      where: {
        supplierId: payment.supplierId,
        ...(payment.companyId ? { companyId: payment.companyId } : {}),
        status: { notIn: ["DRAFT", "CANCELLED"] },
        payments: { none: {} },
      },
      orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
      take: 50,
      select: { id: true, total: true, paidAmount: true },
    });

    const target = pickOldestOpenOrder(openOrders);
    if (!target) {
      skipped += 1;
      continue;
    }

    const allocated = allocationFor(target, Number(payment.amount));
    if (allocated <= 0) {
      skipped += 1;
      continue;
    }

    linked += 1;
    console.log(
      `${APPLY ? "link" : "would link"} payment ${payment.id} (${payment.amount}) -> order ${target.id}, ` +
        `allocated ${allocated}, remaining ${Number(target.total) - (Number(target.paidAmount) + allocated)}`,
    );

    if (APPLY) {
      await prisma.$transaction([
        prisma.purchaseOrder.update({
          where: { id: target.id },
          data: {
            paidAmount: Number(target.paidAmount) + allocated,
            paymentStatus: paymentStatusAfter(target, allocated),
          },
        }),
        prisma.supplierPayment.update({
          where: { id: payment.id },
          data: { purchaseOrderId: target.id },
        }),
      ]);
    }
  }

  console.log(`${linked} payment(s) ${APPLY ? "linked" : "to link"}, ${skipped} with no open order.`);
  if (!APPLY) console.log("Dry run. Re-run with --apply to write.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
