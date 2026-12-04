import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { FULL_ACCESS_ROLES, type Role } from "@/lib/permissions";
import {
  getBackgroundTasksEnabled,
  isBackgroundTasksEnabledByEnv,
  setBackgroundTasksEnabled,
} from "@/lib/background-tasks";
import { getNotificationsEnabled, isNotificationsEnabledByEnv, setNotificationsEnabled } from "@/lib/notifications";
import { getGlobalVatRate, setGlobalVatRate } from "@/lib/vat-settings";

export async function GET() {
  const user = await requireAuth();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!FULL_ACCESS_ROLES.includes(user.role as Role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const [notificationsEnabled, backgroundTasksEnabled, defaultVatRate] = await Promise.all([
    getNotificationsEnabled(),
    getBackgroundTasksEnabled(),
    getGlobalVatRate(),
  ]);
  return NextResponse.json({
    notificationsEnabled,
    backgroundTasksEnabled,
    defaultVatRate,
    envOverride: isNotificationsEnabledByEnv(),
    backgroundTasksEnvOverride: isBackgroundTasksEnabledByEnv(),
  });
}

export async function PATCH(request: Request) {
  const user = await requireAuth();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!FULL_ACCESS_ROLES.includes(user.role as Role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const hasNotifications = typeof body?.notificationsEnabled === "boolean";
  const hasBackgroundTasks = typeof body?.backgroundTasksEnabled === "boolean";
  const hasVatRate = body?.defaultVatRate !== undefined;
  if (!hasNotifications && !hasBackgroundTasks && !hasVatRate) {
    return NextResponse.json(
      { error: "يجب إرسال إعداد واحد على الأقل للتحديث" },
      { status: 400 },
    );
  }

  if (hasVatRate) {
    const rate = typeof body.defaultVatRate === "string" && body.defaultVatRate.trim() === ""
      ? NaN
      : Number(body.defaultVatRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return NextResponse.json(
        { error: "نسبة ضريبة القيمة المضافة يجب أن تكون بين 0 و 100", code: "INVALID_VAT_RATE" },
        { status: 400 },
      );
    }
  }

  const [notificationsEnabled, backgroundTasksEnabled, defaultVatRate] = await Promise.all([
    hasNotifications ? setNotificationsEnabled(body.notificationsEnabled) : getNotificationsEnabled(),
    hasBackgroundTasks ? setBackgroundTasksEnabled(body.backgroundTasksEnabled) : getBackgroundTasksEnabled(),
    hasVatRate ? setGlobalVatRate(body.defaultVatRate) : getGlobalVatRate(),
  ]);
  return NextResponse.json({
    notificationsEnabled,
    backgroundTasksEnabled,
    defaultVatRate,
    envOverride: isNotificationsEnabledByEnv(),
    backgroundTasksEnvOverride: isBackgroundTasksEnabledByEnv(),
  });
}
