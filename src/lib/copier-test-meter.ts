import { prisma } from "@/lib/prisma";

const marker = (testId: string) => `[copierTest:${testId}]`;

/**
 * Keeps a machine's `MeterReading` log in sync with a `CopierTest` whenever
 * the test is linked to a machine and records a counter reading.
 */
export async function syncMachineMeterFromTest(params: {
  testId: string;
  machineId: string | null | undefined;
  blackCounter: number | null | undefined;
  colorCounter: number | null | undefined;
  pageCount: number | null | undefined;
  testDate: Date | null | undefined;
}) {
  const tag = marker(params.testId);
  const reading = params.blackCounter ?? params.pageCount;

  const existing = await prisma.meterReading.findFirst({
    where: { notes: { startsWith: tag } },
    select: { id: true },
  });

  if (!params.machineId || reading == null || !Number.isInteger(reading) || reading < 0) {
    if (existing) {
      await prisma.meterReading.delete({ where: { id: existing.id } });
    }
    return;
  }

  const notes =
    params.colorCounter != null
      ? `${tag} اختبار ماكينة (أسود: ${params.blackCounter ?? reading} / ألوان: ${params.colorCounter})`
      : `${tag} اختبار ماكينة`;

  if (existing) {
    await prisma.meterReading.update({
      where: { id: existing.id },
      data: {
        machineId: params.machineId,
        reading,
        readingDate: params.testDate ?? new Date(),
        notes,
      },
    });
  } else {
    await prisma.meterReading.create({
      data: {
        machineId: params.machineId,
        reading,
        source: "MANUAL",
        readingDate: params.testDate ?? new Date(),
        notes,
      },
    });
  }
}

export async function deleteMachineMeterForTest(testId: string) {
  await prisma.meterReading.deleteMany({
    where: { notes: { startsWith: marker(testId) } },
  });
}
