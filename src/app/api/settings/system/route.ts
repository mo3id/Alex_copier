import { NextResponse } from "next/server";
import { requireAction, requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import {
  getBackgroundTasksEnabled,
  isBackgroundTasksEnabledByEnv,
  setBackgroundTasksEnabled,
} from "@/lib/background-tasks";
import { getNotificationsEnabled, isNotificationsEnabledByEnv, setNotificationsEnabled } from "@/lib/notifications";
import { getGlobalVatRate, setGlobalVatRate } from "@/lib/vat-settings";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { REFERENCE_TAGS, invalidateReference } from "@/lib/reference-cache";

export async function GET() {
  // The screen guard is the permission matrix, not the role list: a role whose
  // settings page was taken away must not read the system settings either.
  const user = await requirePageAccess("settings");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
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
  // Writing a global setting is the settings screen's edit action.
  const user = await requireAction("settings", "edit");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }
  const body = await request.json().catch(() => ({}));
  // A misspelt setting used to fall through to "send at least one setting",
  // which says nothing about the field that was actually wrong.
  const unknownField = rejectUnknownFields(body, [
    "notificationsEnabled",
    "backgroundTasksEnabled",
    "defaultVatRate",
  ]);
  if (unknownField) {
    return NextResponse.json(unknownField, { status: 400 });
  }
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
  // The cached copy of the rate is what every new invoice reads; without this
  // a saved change would sit behind the cache for up to five minutes.
  if (hasVatRate) invalidateReference(REFERENCE_TAGS.vat);
  return NextResponse.json({
    notificationsEnabled,
    backgroundTasksEnabled,
    defaultVatRate,
    envOverride: isNotificationsEnabledByEnv(),
    backgroundTasksEnvOverride: isBackgroundTasksEnabledByEnv(),
  });
}
