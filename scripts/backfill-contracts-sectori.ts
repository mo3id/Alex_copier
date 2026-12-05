import "dotenv/config";
import { prisma } from "@/lib/prisma";

async function main() {
  const sectori = await prisma.company.findFirst({
    where: { OR: [{ name: { contains: "قطاعي" } }, { nameAr: { contains: "قطاعي" } }] },
    select: { id: true, name: true, nameAr: true },
  });
  if (!sectori) {
    console.error("شركة القطاعي غير موجودة");
    process.exit(1);
  }

  const [beforeNull, beforeSectori] = await Promise.all([
    prisma.contract.count({ where: { companyId: null } }),
    prisma.contract.count({ where: { companyId: sectori.id } }),
  ]);

  console.log(`BEFORE: null=${beforeNull}, sectori(${sectori.nameAr || sectori.name})=${beforeSectori}`);

  if (beforeNull !== 1664) {
    console.error(`Expected 1664 null-company contracts before backfill, got ${beforeNull}. Aborting.`);
    process.exit(2);
  }

  const updated = await prisma.contract.updateMany({
    where: { companyId: null },
    data: { companyId: sectori.id },
  });

  const [afterNull, afterSectori] = await Promise.all([
    prisma.contract.count({ where: { companyId: null } }),
    prisma.contract.count({ where: { companyId: sectori.id } }),
  ]);

  console.log(`UPDATED: ${updated.count}`);
  console.log(`AFTER: null=${afterNull}, sectori=${afterSectori}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
