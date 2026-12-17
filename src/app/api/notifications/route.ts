import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { getBackgroundTasksEnabled } from "@/lib/background-tasks";
import {
  createNotification,
  getNotificationsEnabled,
  getNotificationsForUser,
  getUnreadNotificationsCount,
  markAllNotificationsAsRead,
  runBusinessNotificationSweep,
} from "@/lib/notifications";

const notificationSchema = z.object({
  userId: z.string().optional(),
  senderId: z.string().optional().nullable(),
  title: z.string().min(1),
  message: z.string().min(1),
  type: z.enum([
    "SYSTEM",
    "SERVICE_REQUEST_CREATED",
    "SERVICE_REQUEST_ASSIGNED",
    "SERVICE_REQUEST_UPDATED",
    "MACHINE_STATUS_CHANGED",
    "CONTRACT_EXPIRING",
    "LOW_STOCK",
    "PAYMENT_PENDING",
    "PAYMENT_APPROVED",
    "PAYMENT_REJECTED",
  ]).optional(),
  category: z.enum([
    "GENERAL",
    "SYSTEM",
    "SERVICE_REQUEST",
    "MACHINE",
    "INVENTORY",
    "PAYMENT",
    "CONTRACT",
  ]).optional(),
  entityType: z.string().optional().nullable(),
  entityId: z.string().optional().nullable(),
  actionUrl: z.string().optional().nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "CRITICAL"]).optional(),
  metadata: z.record(z.string(), z.any()).optional().nullable(),
});

async function GET__raw(request: Request) {
  try {
    // Notifications are per-user, so any signed-in account may read its own.
    // Requiring the dashboard page hid them from roles that do not have it.
    // requireAuth() is the guard here, so its answer is the whole answer: a
    // second call only paid for the same session and user read again.
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json(
        { error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const [enabled, backgroundTasksEnabled] = await Promise.all([
      getNotificationsEnabled(),
      getBackgroundTasksEnabled(),
    ]);
    if (enabled && backgroundTasksEnabled) {
      // Opportunistic business sweep (contract expiry / low stock), throttled internally.
      void runBusinessNotificationSweep().catch(() => undefined);
    }

    const { searchParams } = new URL(request.url);
    const unreadOnly = searchParams.get("unread") === "true";
    const take = Number(searchParams.get("limit") ?? "20");
    const page = Number(searchParams.get("page") ?? "1");
    const type = searchParams.get("type") ?? undefined;
    const category = searchParams.get("category") ?? undefined;

    const result = await getNotificationsForUser(user.id, {
      unreadOnly,
      take: Number.isFinite(take) ? Math.max(1, Math.min(take, 50)) : 20,
      page: Number.isFinite(page) ? Math.max(1, page) : 1,
      type,
      category,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("[notifications] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await request.json();
    const data = notificationSchema.parse(body);

    const targetUserId = data.userId ?? user.id;
    const isAllowed =
      targetUserId === user.id ||
      ["GENERAL_MANAGER", "COMPANY_MANAGER", "MAINTENANCE_MANAGER", "WORKSHOP_MANAGER", "ACCOUNTANT"].includes(
        String((user as { role?: string }).role ?? ""),
      );

    if (!isAllowed) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    // 200 means "done". Notifications being switched off is not a success:
    // nothing was created, and a caller that trusts the status goes on as if
    // an alert had reached someone.
    if (!(await getNotificationsEnabled())) {
      return NextResponse.json(
        { error: "الإشعارات متوقفة", message: "الإشعارات متوقفة", code: "NOTIFICATIONS_DISABLED", disabled: true, unreadCount: 0 },
        { status: 409 },
      );
    }

    const notification = await createNotification({
      userId: targetUserId,
      senderId: data.senderId ?? user.id,
      title: data.title,
      message: data.message,
      type: data.type ?? "SYSTEM",
      category: data.category ?? "GENERAL",
      entityType: data.entityType ?? null,
      entityId: data.entityId ?? null,
      actionUrl: data.actionUrl ?? null,
      priority: data.priority ?? "NORMAL",
      metadata: data.metadata ?? null,
    });

    return NextResponse.json(
      {
        message: notification ? "Notification created" : "الإشعارات متوقفة",
        ...(notification ? {} : { error: "الإشعارات متوقفة", code: "NOTIFICATIONS_DISABLED" }),
        notification,
        unreadCount: await getUnreadNotificationsCount(targetUserId),
        disabled: !notification,
      },
      { status: notification ? 201 : 409 },
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid notification payload" }, { status: 400 });
    }

    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

async function PATCH__raw(request: Request) {
  try {
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await request.json();
    if (body?.markAllAsRead) {
      const updatedCount = await markAllNotificationsAsRead(user.id);
      return NextResponse.json({
        message: "تم تعليم الإشعارات كمقروءة",
        updatedCount,
        unreadCount: 0,
      });
    }

    return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
