/**
 * Fill the machine counter log from the tests that already exist.
 *
 * The counter log (MeterReading) is empty while 17,105 copier tests carry a
 * black counter, so every machine screen shows "—" as its current counter. The
 * readings are not missing from the business — they are sitting on the tests.
 *
 * Rules this script keeps:
 *  - It invents nothing. A reading is written only where a test row already
 *    holds that number, with that test's date and a note naming the test.
 *  - It takes each machine's LATEST test as its current reading, so the screen
 *    says what the last visit said.
 *  - It is repeatable: a machine that already has a reading is left alone.
 *  - It is reversible: every row it writes carries the tag [backfill:tests],
 *    and --revert deletes exactly those rows.
 *
 *   npx tsx scripts/backfill-meter-readings.ts            # dry run, counts only
 *   npx tsx scripts/backfill-meter-readings.ts --apply    # write
 *   npx tsx scripts/backfill-meter-readings.ts --revert   # remove what it wrote
 */
import { prisma } from "@/lib/prisma";

const TAG = "[backfill:tests]";
const apply = process.argv.includes("--apply");
const revert = process.argv.includes("--revert");

async function main() {
  if (revert) {
    const doomed = await prisma.meterReading.findMany({
      where: { notes: { startsWith: TAG } },
      select: { id: true },
    });
    if (!apply) {
      console.log(`dry run: would delete ${doomed.length} backfilled readings (pass --apply --revert to do it)`);
      return;
    }
    const result = await prisma.meterReading.deleteMany({
      where: { id: { in: doomed.map((r) => r.id) } },
    });
    console.log(`reverted: deleted ${result.count} backfilled readings`);
    return;
  }

  const machines = await prisma.machine.findMany({
    select: { id: true, serialNumber: true },
  });
  const withReadings = new Set(
    (await prisma.meterReading.findMany({ select: { machineId: true }, distinct: ["machineId"] })).map((r) => r.machineId),
  );

  // One query for every test that carries a black counter, newest first, then
  // the first row seen for a machine is its latest. Asking per machine instead
  // meant 2,352 round trips across the Atlantic and ran for minutes.
  const tests = await prisma.copierTest.findMany({
    where: { machineId: { not: null }, blackCounter: { not: null } },
    orderBy: [{ testDate: "desc" }, { createdAt: "desc" }],
    select: { id: true, machineId: true, blackCounter: true, colorCounter: true, testDate: true, createdAt: true },
  });
  const latestByMachine = new Map<string, (typeof tests)[number]>();
  for (const test of tests) {
    const key = test.machineId as string;
    if (!latestByMachine.has(key)) latestByMachine.set(key, test);
  }

  let scanned = 0;
  let skippedExisting = 0;
  let skippedNoTest = 0;
  const rows: Array<{
    machineId: string;
    reading: number;
    colorReading: number | null;
    readingDate: Date;
    notes: string;
  }> = [];

  for (const machine of machines) {
    scanned += 1;
    if (withReadings.has(machine.id)) {
      skippedExisting += 1;
      continue;
    }
    const latest = latestByMachine.get(machine.id);
    if (!latest || latest.blackCounter == null) {
      skippedNoTest += 1;
      continue;
    }
    rows.push({
      machineId: machine.id,
      reading: latest.blackCounter,
      colorReading: latest.colorCounter ?? null,
      readingDate: latest.testDate ?? latest.createdAt,
      notes: `${TAG} من اختبار الماكينة ${latest.id}`,
    });
  }

  const planned = rows.length;
  console.log(
    [
      `machines scanned: ${scanned}`,
      `already have a reading: ${skippedExisting}`,
      `no test with a black counter: ${skippedNoTest}`,
      `readings to write: ${planned}`,
    ].join("\n"),
  );

  if (!apply) {
    console.log("dry run: nothing written (pass --apply to write)");
    return;
  }

  let written = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const result = await prisma.meterReading.createMany({
      data: chunk.map((row) => ({
        machineId: row.machineId,
        reading: row.reading,
        colorReading: row.colorReading,
        readingDate: row.readingDate,
        source: "MANUAL" as const,
        notes: row.notes,
      })),
    });
    written += result.count;
    console.log(`  written ${written}/${planned}`);
  }
  console.log(`done: wrote ${written} readings`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
