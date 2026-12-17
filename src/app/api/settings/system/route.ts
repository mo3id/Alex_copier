import { NextResponse } from "next/server";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import {
  getBackgroundTasksEnabled,
  isBackgroundTasksEnabledByEnv,
  setBackgroundTasksEnabled,
} from "@/lib/background-tasks";
import { getNotificationsEnabled, isNotificationsEnabledByEnv, setNotificationsEnabled } from "@/lib/notifications";
import { getGlobalVatRate, setGlobalVatRate } from "@/lib/vat-settings";

export async function GET() {
  // The settings page's own permission decides this, not the role's name: a
  // role that has no settings page must not reach the global VAT rate or the
  // notification and background-task switches.
  // The settings action decides this, not the role's name: a role with no
  // settings page must not reach the global VAT rate or the notification and
  // background-task switches.
  const user = await requireAction("settings", "view");
  if (!user) {
    const authed = await requireAuth();
    if (!authed) return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }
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
  const user = await requireAction("settings", "edit");
  if (!user) {
    const authed = await requireAuth();
    if (!authed) return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }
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
