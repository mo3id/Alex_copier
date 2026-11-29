import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { FULL_ACCESS_ROLES, type Role } from "@/lib/permissions";
import {
  getBackgroundTasksEnabled,
  isBackgroundTasksEnabledByEnv,
  setBackgroundTasksEnabled,
} from "@/lib/background-tasks";
import { getNotificationsEnabled, isNotificationsEnabledByEnv, setNotificationsEnabled } from "@/lib/notifications";

export async function GET() {
  const user = await requireAuth();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!FULL_ACCESS_ROLES.includes(user.role as Role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const [notificationsEnabled, backgroundTasksEnabled] = await Promise.all([
    getNotificationsEnabled(),
    getBackgroundTasksEnabled(),
  ]);
  return NextResponse.json({
    notificationsEnabled,
    backgroundTasksEnabled,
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
  if (!hasNotifications && !hasBackgroundTasks) {
    return NextResponse.json({ error: "notificationsEnabled or backgroundTasksEnabled must be boolean" }, { status: 400 });
  }

  const [notificationsEnabled, backgroundTasksEnabled] = await Promise.all([
    hasNotifications ? setNotificationsEnabled(body.notificationsEnabled) : getNotificationsEnabled(),
    hasBackgroundTasks ? setBackgroundTasksEnabled(body.backgroundTasksEnabled) : getBackgroundTasksEnabled(),
  ]);
  return NextResponse.json({
    notificationsEnabled,
    backgroundTasksEnabled,
    envOverride: isNotificationsEnabledByEnv(),
    backgroundTasksEnvOverride: isBackgroundTasksEnabledByEnv(),
  });
}
