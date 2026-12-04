import { prisma } from "@/lib/prisma";
import { DEFAULT_VAT_RATE, normalizeVatRate } from "@/lib/vat";

const SYSTEM_SETTING_ID = "system";

export function clearVatRateCache() {
  // No-op: always reads fresh from DB so serverless instances never serve stale VAT.
}

export async function getGlobalVatRate(): Promise<number> {
  try {
    const row = await prisma.systemSetting.findUnique({
      where: { id: SYSTEM_SETTING_ID },
      select: { defaultVatRate: true },
    });
    return normalizeVatRate(row?.defaultVatRate, DEFAULT_VAT_RATE);
  } catch {
    return DEFAULT_VAT_RATE;
  }
}

export async function setGlobalVatRate(rawRate: unknown): Promise<number> {
  const rate = typeof rawRate === "string" && rawRate.trim() === "" ? NaN : Number(rawRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error("نسبة ضريبة القيمة المضافة يجب أن تكون بين 0 و 100");
  }
  const safe = Math.round(rate * 100) / 100;
  const row = await prisma.systemSetting.upsert({
    where: { id: SYSTEM_SETTING_ID },
    update: { defaultVatRate: safe },
    create: { id: SYSTEM_SETTING_ID, defaultVatRate: safe },
    select: { defaultVatRate: true },
  });
  return normalizeVatRate(row.defaultVatRate, DEFAULT_VAT_RATE);
}
