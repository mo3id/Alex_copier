import { prisma } from "@/lib/prisma";

const SYSTEM_SETTING_ID = "system";
const CACHE_MS = 30_000;
let cache: { value: boolean; expiresAt: number } | null = null;

export function isBackgroundTasksEnabledByEnv(): boolean {
  const raw = (process.env.BACKGROUND_TASKS_ENABLED ?? process.env.SYSTEM_BACKGROUND_TASKS_ENABLED ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  return false;
}

export async function getBackgroundTasksEnabled(): Promise<boolean> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.value;
  const envEnabled = isBackgroundTasksEnabledByEnv();
  try {
    const row = await prisma.systemSetting.findUnique({
      where: { id: SYSTEM_SETTING_ID },
      select: { backgroundTasksEnabled: true },
    });
    const value = envEnabled || Boolean(row?.backgroundTasksEnabled);
    cache = { value, expiresAt: now + CACHE_MS };
    return value;
  } catch {
    cache = { value: envEnabled, expiresAt: now + CACHE_MS };
    return envEnabled;
  }
}

export async function setBackgroundTasksEnabled(enabled: boolean): Promise<boolean> {
  const safe = Boolean(enabled);
  const row = await prisma.systemSetting.upsert({
    where: { id: SYSTEM_SETTING_ID },
    update: { backgroundTasksEnabled: safe },
    create: { id: SYSTEM_SETTING_ID, backgroundTasksEnabled: safe },
    select: { backgroundTasksEnabled: true },
  });
  cache = {
    value: isBackgroundTasksEnabledByEnv() || Boolean(row.backgroundTasksEnabled),
    expiresAt: Date.now() + CACHE_MS,
  };
  return Boolean(row.backgroundTasksEnabled);
}
