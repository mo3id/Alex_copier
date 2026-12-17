"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { useBackgroundTasksEnabled } from "@/components/BackgroundTasksProvider";

/**
 * One notifications request for the whole shell.
 *
 * The sidebar asked for ?limit=1 only to learn whether notifications are on, and
 * the header asked for ?limit=10 for the list and the badge. That was two calls
 * on every load of every page, and the route is not cheap: it reads the user,
 * the notification setting and the background-task setting, then counts twice
 * and lists once. Sharing the answer removes the duplicate; it does not make the
 * single call faster, which is why the first fetch still happens off the critical
 * path (nothing waits for it).
 */
export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  actionUrl?: string | null;
  priority?: string | null;
  sender?: { id?: string; name?: string } | null;
}

interface NotificationsValue {
  items: NotificationItem[];
  unreadCount: number;
  disabled: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  markAllRead: () => Promise<void>;
  markOneRead: (id: string) => Promise<void>;
}

const EMPTY: NotificationsValue = {
  items: [],
  unreadCount: 0,
  disabled: false,
  loading: true,
  refresh: async () => {},
  markAllRead: async () => {},
  markOneRead: async () => {},
};

const NotificationsContext = createContext<NotificationsValue>(EMPTY);

const POLL_MS = 30_000;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const backgroundTasksEnabled = useBackgroundTasksEnabled();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [disabled, setDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch("/api/notifications?limit=10", { cache: "no-store" });
      if (!response.ok) return;
      const payload = await response.json();
      setDisabled(Boolean(payload.disabled));
      setItems(Array.isArray(payload.items) ? payload.items : []);
      setUnreadCount(Number(payload.unreadCount ?? 0));
    } catch {
      // Silent: the bell simply keeps its last state.
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  const markAllRead = useCallback(async () => {
    try {
      await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAllAsRead: true }),
      });
    } finally {
      await refresh();
    }
  }, [refresh]);

  const markOneRead = useCallback(
    async (id: string) => {
      try {
        await fetch(`/api/notifications/${id}`, { method: "PATCH" });
      } finally {
        await refresh();
      }
    },
    [refresh],
  );

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refresh();
    });
    const timer = backgroundTasksEnabled ? window.setInterval(() => void refresh(), POLL_MS) : null;
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [status, backgroundTasksEnabled, refresh]);

  const value = useMemo<NotificationsValue>(
    () => ({ items, unreadCount, disabled, loading, refresh, markAllRead, markOneRead }),
    [items, unreadCount, disabled, loading, refresh, markAllRead, markOneRead],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsValue {
  return useContext(NotificationsContext);
}
