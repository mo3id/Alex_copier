import "dotenv/config";
import { prisma } from "../src/lib/prisma";

async function main() {
  // Make Treasury.companyId nullable so a shared group treasury can exist
  await prisma.$executeRawUnsafe('ALTER TABLE "Treasury" ALTER COLUMN "companyId" DROP NOT NULL');

  // Remove the 3 accidental duplicate test treasuries (all 0 transactions)
  await prisma.treasury.deleteMany({
    where: {
      id: {
        in: [
          "cmx4h1jti000008jk5ma2zha0",
          "cmx4hd9kj000008js0grv6d6z",
          "cmx4heo2j000007l54v679138",
        ],
      },
    },
  });

  // Update the 3 company treasuries (preserving existing transactions & balances)
  await prisma.treasury.update({
    where: { id: "cmx3b5uc8000008i7p4vez6y2" },
    data: { name: "خزينة شركة الجملة آلات", isDefault: true, isActive: true },
  });
  await prisma.treasury.update({
    where: { id: "cmx3bll0s000007judjgxg91l" },
    data: { name: "خزينة شركة الجملة قطع غيار", isDefault: true, isActive: true },
  });
  await prisma.treasury.update({
    where: { id: "cmx3ien43000007jmjngmgun4" },
    data: { name: "خزينة شركة القطاعي", isDefault: true, isActive: true },
  });

  // Ensure the shared main treasury for all companies exists with updated name
  const existingGroup = await prisma.treasury.findFirst({
    where: { companyId: null, code: "GROUP-MAIN" },
  });
  if (existingGroup) {
    await prisma.treasury.update({
      where: { id: existingGroup.id },
      data: {
        name: "الخزينة الرئيسية لكل الشركات (م. رضا المدير)",
        isDefault: true,
        isActive: true,
      },
    });
  } else {
    await prisma.treasury.create({
      data: {
        companyId: null,
        code: "GROUP-MAIN",
        name: "الخزينة الرئيسية لكل الشركات (م. رضا المدير)",
        type: "CASH",
        currency: "EGP",
        openingBalance: 0,
        currentBalance: 0,
        allowNegative: true,
        isDefault: true,
        isActive: true,
      },
    });
  }

  const final = await prisma.treasury.findMany({
    include: {
      company: { select: { id: true, nameAr: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ companyId: "asc" }, { createdAt: "asc" }],
  });
  console.log("FINAL_TREASURIES:", JSON.stringify(final, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
