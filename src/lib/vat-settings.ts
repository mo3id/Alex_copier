import { prisma } from "@/lib/prisma";
import { DEFAULT_VAT_RATE, normalizeVatRate } from "@/lib/vat";

const SYSTEM_SETTING_ID = "system";
const VAT_CACHE_MS = 30_000;
let vatCache: { value: number; expiresAt: number } | null = null;

export function clearVatRateCache() {
  vatCache = null;
}

export async function getGlobalVatRate(): Promise<number> {
  const now = Date.now();
  if (vatCache && vatCache.expiresAt > now) return vatCache.value;
  try {
    const row = await prisma.systemSetting.findUnique({
      where: { id: SYSTEM_SETTING_ID },
      select: { defaultVatRate: true },
    });
    const value = normalizeVatRate(row?.defaultVatRate, DEFAULT_VAT_RATE);
    vatCache = { value, expiresAt: now + VAT_CACHE_MS };
    return value;
  } catch {
    vatCache = { value: DEFAULT_VAT_RATE, expiresAt: now + VAT_CACHE_MS };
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
  const value = normalizeVatRate(row.defaultVatRate, DEFAULT_VAT_RATE);
  vatCache = { value, expiresAt: Date.now() + VAT_CACHE_MS };
  return value;
}
