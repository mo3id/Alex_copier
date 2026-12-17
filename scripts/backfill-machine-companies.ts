/**
 * Backfill: give every machine the company that owns it.
 *
 * `Machine.companyId` is new. Until it is filled, a company-scoped role reaches
 * a machine only through the product, a contract or the owner's ledger, and a
 * machine with none of those is visible to nobody but a group-level reader.
 *
 * The signals, strongest first:
 *   1. the company of the product the machine was sold from,
 *   2. the company of a contract the machine is attached to,
 *   3. the company of the ledger of the customer who currently owns it.
 *
 * A row is written only when exactly one company comes out of those signals:
 * one signal, or several that agree. Rows where the signals disagree, and rows
 * with no signal at all, are left null and listed in the report file, because
 * guessing there would move a machine into a company nobody chose.
 *
 * The same report lists the users who hold a company-scoped role with no
 * company: they are not changed here, they are the user's to decide.
 *
 * DRY RUN BY DEFAULT. It prints what it would write and writes nothing.
 *
 *   npx tsx scripts/backfill-machine-companies.ts
 *   npx tsx scripts/backfill-machine-companies.ts --apply
 *   npx tsx scripts/backfill-machine-companies.ts --apply --report /tmp/report.md
 */

import "dotenv/config";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const APPLY = process.argv.includes("--apply");
const reportFlag = process.argv.indexOf("--report");
const REPORT_PATH = reportFlag > -1 && process.argv[reportFlag + 1]
  ? process.argv[reportFlag + 1]
  : "machine-company-backfill-report.md";

/** Roles that work across companies; every other role needs a company. */
const GROUP_LEVEL_ROLES = ["GENERAL_MANAGER", "ACCOUNTANT"];

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

type Signal = { source: string; companyId: string };

async function main() {
  const machines = await prisma.machine.findMany({
    where: { companyId: null },
    select: {
      id: true,
      serialNumber: true,
      product: { select: { companyId: true, name: true } },
      contracts: { select: { contract: { select: { contractNumber: true, companyId: true } } } },
      currentOwner: {
        select: { name: true, ledgers: { select: { companyId: true } } },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const companies = await prisma.company.findMany({ select: { id: true, name: true, nameAr: true } });
  const companyLabel = (id: string) => {
    const found = companies.find((c) => c.id === id);
    return found ? found.nameAr || found.name : id;
  };

  const fill: Array<{ id: string; serialNumber: string; companyId: string; why: string }> = [];
  const conflicts: Array<{ serialNumber: string; signals: Signal[] }> = [];
  const noSignal: Array<{ serialNumber: string; owner: string | null }> = [];

  for (const machine of machines) {
    const signals: Signal[] = [];
    if (machine.product?.companyId) {
      signals.push({ source: `المنتج ${machine.product.name}`, companyId: machine.product.companyId });
    }
    for (const link of machine.contracts) {
      if (link.contract?.companyId) {
        signals.push({ source: `العقد ${link.contract.contractNumber}`, companyId: link.contract.companyId });
      }
    }
    for (const ledger of machine.currentOwner?.ledgers ?? []) {
      if (ledger.companyId) {
        signals.push({ source: `دفتر العميل ${machine.currentOwner?.name ?? ""}`, companyId: ledger.companyId });
      }
    }

    const distinct = [...new Set(signals.map((s) => s.companyId))];
    if (distinct.length === 1) {
      fill.push({
        id: machine.id,
        serialNumber: machine.serialNumber,
        companyId: distinct[0],
        why: [...new Set(signals.map((s) => s.source))].join(" + "),
      });
    } else if (distinct.length > 1) {
      conflicts.push({ serialNumber: machine.serialNumber, signals });
    } else {
      noSignal.push({ serialNumber: machine.serialNumber, owner: machine.currentOwner?.name ?? null });
    }
  }

  // Users a company-scoped role was given to without a company. Reported, never
  // changed: which company each of them belongs to is the user's call.
  const users = await prisma.user.findMany({
    where: { companyId: null },
    select: { id: true, name: true, phone: true, role: true, roleId: true, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  const customRoles = await prisma.role.findMany({ select: { id: true, key: true, name: true } });
  const usersNeedingCompany = users.filter((user) => {
    const key = customRoles.find((role) => role.id === user.roleId)?.key ?? user.role;
    return !GROUP_LEVEL_ROLES.includes(key ?? "");
  });

  console.log(`machines with no company: ${machines.length}`);
  console.log(`  can be filled from one signal: ${fill.length}`);
  console.log(`  signals disagree: ${conflicts.length}`);
  console.log(`  no signal at all: ${noSignal.length}`);
  console.log(`users with a company-scoped role and no company: ${usersNeedingCompany.length}`);

  if (APPLY && fill.length > 0) {
    for (const row of fill) {
      await prisma.machine.update({ where: { id: row.id }, data: { companyId: row.companyId } });
    }
    console.log(`wrote companyId on ${fill.length} machines`);
  } else if (!APPLY) {
    console.log("dry run: nothing written. Pass --apply to write.");
  }

  const lines: string[] = [];
  lines.push("# تقرير تعبئة شركة الماكينات");
  lines.push("");
  lines.push(`تاريخ التشغيل: ${new Date().toISOString()}`);
  lines.push(`الوضع: ${APPLY ? "تنفيذ فعلي (--apply)" : "معاينة بدون كتابة (dry run)"}`);
  lines.push("");
  lines.push(`## ما تمت تعبئته (${fill.length})`);
  lines.push("");
  if (fill.length === 0) lines.push("لا شيء.");
  for (const row of fill) {
    lines.push(`- ${row.serialNumber} → ${companyLabel(row.companyId)} (${row.why})`);
  }
  lines.push("");
  lines.push(`## ما تُرك بدون شركة لأن الإشارات متعارضة (${conflicts.length})`);
  lines.push("");
  if (conflicts.length === 0) lines.push("لا شيء.");
  for (const row of conflicts) {
    const parts = row.signals.map((s) => `${s.source}: ${companyLabel(s.companyId)}`).join(" | ");
    lines.push(`- ${row.serialNumber} — ${parts}`);
  }
  lines.push("");
  lines.push(`## ما تُرك بدون شركة لأنه لا توجد إشارة (${noSignal.length})`);
  lines.push("");
  if (noSignal.length === 0) lines.push("لا شيء.");
  for (const row of noSignal) {
    lines.push(`- ${row.serialNumber} — المالك الحالي: ${row.owner ?? "بدون مالك"}`);
  }
  lines.push("");
  lines.push(`## مستخدمون بدور مرتبط بشركة وبدون شركة (${usersNeedingCompany.length})`);
  lines.push("");
  lines.push("لم يُغيَّر أي مستخدم. كل واحد من دول محتاج قرارك: يتحدد له شركة، أو يتحول لدور على مستوى المجموعة.");
  lines.push("");
  if (usersNeedingCompany.length === 0) lines.push("لا شيء.");
  for (const user of usersNeedingCompany) {
    const key = customRoles.find((role) => role.id === user.roleId)?.key ?? user.role;
    lines.push(`- ${user.name} (${user.phone}) — الدور: ${key}${user.isActive ? "" : " — موقوف"}`);
  }
  lines.push("");

  writeFileSync(REPORT_PATH, lines.join("\n"), "utf8");
  console.log(`report: ${REPORT_PATH}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
