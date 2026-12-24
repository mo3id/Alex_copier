"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { goToSignIn } from "@/lib/sign-in-redirect";
import { useSessionUser } from "@/components/SessionUserProvider";
import type { ActionKey } from "@/lib/rbac-catalog";
import { isIrreducibleRole, type Page } from "@/lib/permissions";
import { useBackgroundTasksEnabled } from "@/components/BackgroundTasksProvider";

interface PermissionState {
  roleKey: string;
  isSystem: boolean;
  pages: Set<string>;
  actions: Set<string>;
}

interface PermissionsContextValue extends PermissionState {
  ready: boolean;
  can: (page: Page) => boolean;
  canAct: (page: Page, action: ActionKey) => boolean;
  refresh: () => Promise<void>;
}

const EMPTY: PermissionState = { roleKey: "", isSystem: false, pages: new Set(), actions: new Set() };

const PermissionsContext = createContext<PermissionsContextValue>({
  ...EMPTY,
  ready: false,
  can: () => false,
  canAct: () => false,
  refresh: async () => {},
});

/** How often to ask whether the matrix moved. Cheap: one small JSON response. */
const POLL_MS = 20_000;
const PERM_CACHE_TTL_MS = 5 * 60_000;

interface CachedPermsPayload {
  userId: string;
  stamp: string | null;
  roleKey: string;
  isSystem: boolean;
  pages: string[];
  actions: string[];
  cachedAt: number;
}

function readCachedPermissions(userId?: string): FetchResult | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`erp_perm_cache_v1_${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPermsPayload;
    if (parsed.userId !== userId) return null;
    if (Date.now() - parsed.cachedAt > PERM_CACHE_TTL_MS) return null;
    return {
      stamp: parsed.stamp,
      state: {
        roleKey: parsed.roleKey,
        isSystem: parsed.isSystem,
        pages: new Set(parsed.pages),
        actions: new Set(parsed.actions),
      },
    };
  } catch {
    return null;
  }
}

function writeCachedPermissions(userId: string | undefined, result: FetchResult | null) {
  if (!userId || typeof window === "undefined") return;
  try {
    if (!result || !result.state.roleKey) {
      window.sessionStorage.removeItem(`erp_perm_cache_v1_${userId}`);
      return;
    }
    const payload: CachedPermsPayload = {
      userId,
      stamp: result.stamp,
      roleKey: result.state.roleKey,
      isSystem: result.state.isSystem,
      pages: [...result.state.pages],
      actions: [...result.state.actions],
      cachedAt: Date.now(),
    };
    window.sessionStorage.setItem(`erp_perm_cache_v1_${userId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

interface FetchResult {
  state: PermissionState;
  stamp: string | null;
  /** The session itself is gone: the reader has to sign in again. */
  expired?: boolean;
}

/**
 * Reads the caller's permissions. Returns the data rather than setting state,
 * so the callers decide when to apply it.
 */
async function fetchPermissions(): Promise<FetchResult | null> {
  // Bounded: a request with no deadline leaves the shell on its splash for ever.
  // A timeout is answered as "the session is gone", which the caller turns into
  // one trip to the sign-in screen.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch("/api/permissions/me", { cache: "no-store", signal: controller.signal });
  } catch {
    return { state: EMPTY, stamp: null, expired: true };
  } finally {
    clearTimeout(timer);
  }
  // A 401 is not «no permissions»: it means the session expired, and telling an
  // accountant «غير مصرح بالدخول — راجع مدير النظام» sends him to the wrong
  // person. A 403 is the real thing: a valid session that lost its access.
  if (res.status === 401) return { state: EMPTY, stamp: null, expired: true };
  if (res.status === 403) return { state: EMPTY, stamp: null };
  if (!res.ok) return null;

  const data = (await res.json()) as {
    role: { key: string; isSystem: boolean };
    pages: string[];
    actions: string[];
  };

  return {
    stamp: res.headers.get("X-Permissions-Stamp"),
    state: {
      roleKey: data.role.key,
      isSystem: data.role.isSystem,
      pages: new Set(data.pages),
      actions: new Set(data.actions),
    },
  };
}

/**
 * What the server already knows about this request. Handing it down means the
 * first paint has the real permissions, so a page's own data request starts
 * immediately instead of waiting for /api/permissions/me to answer.
 */
export interface InitialPermissions {
  userId: string;
  roleKey: string;
  isSystem: boolean;
  pages: string[];
  actions: string[];
}

export function PermissionsProvider({ children, initial }: { children: ReactNode; initial?: InitialPermissions | null }) {
  const sessionUser = useSessionUser();
  const status = sessionUser.ready ? "authenticated" : "loading";
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const seeded = useRef(false);
  const backgroundTasksEnabled = useBackgroundTasksEnabled();
  const router = useRouter();
  const [fetched, setFetched] = useState<PermissionState>(() =>
    initial
      ? { roleKey: initial.roleKey, isSystem: initial.isSystem, pages: new Set(initial.pages), actions: new Set(initial.actions) }
      : EMPTY,
  );
  const [loaded, setLoaded] = useState(Boolean(initial));
  const stampRef = useRef<string | null>(null);

  const apply = useCallback((result: FetchResult | null) => {
    if (result === null) {
      setLoaded(true);
      return;
    }
    if (result.expired) {
      // One trip to the sign-in screen, decided by the tested state machine: it
      // refuses to navigate when this tab just did, and it refuses to navigate
      // away from the sign-in screen at all. The old router.replace here could
      // be dropped mid-flight and left the reader on the splash.
      setLoaded(false);
      goToSignIn();
      return;
    }
    stampRef.current = result.stamp;
    setFetched(result.state);
    setLoaded(true);
    writeCachedPermissions(session?.user?.id, result);
  }, [session?.user?.id, router]);

  const load = useCallback(async () => {
    try {
      apply(await fetchPermissions());
    } catch {
      // Network blip: keep whatever we already had rather than blanking the UI.
      apply(null);
    }
  }, [apply]);

  // Signing out is derived from the session rather than stored, so no effect
  // has to reset state when it happens.
  const signedOut = status !== "loading" && !sessionUser.user;
  const state = signedOut ? EMPTY : fetched;
  const ready = status !== "loading" && (signedOut || loaded);

  useEffect(() => {
    if (status !== "authenticated") return;
    // The server already handed down this user's permissions; do not ask again
    // on the first paint, and remember them for the next navigation.
    if (initial && !seeded.current) {
      seeded.current = true;
      writeCachedPermissions(session?.user?.id, {
        stamp: null,
        state: { roleKey: initial.roleKey, isSystem: initial.isSystem, pages: new Set(initial.pages), actions: new Set(initial.actions) },
      });
      return;
    }
    let cancelled = false;
    const cached = readCachedPermissions(session?.user?.id);
    if (cached) {
      // Stale-while-revalidate: render instantly from cache, then verify the server
      // stamp immediately so any role or permission change applies on first load.
      void Promise.resolve(cached).then((res) => {
        if (cancelled) return;
        stampRef.current = res.stamp;
        setFetched(res.state);
        setLoaded(true);
      });
      fetch("/api/permissions/stamp", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then(async (body: { stamp?: string } | null) => {
          if (cancelled || !body?.stamp) return;
          if (body.stamp !== cached.stamp) {
            apply(await fetchPermissions());
          }
        })
        .catch(() => {
          /* keep cached state if offline */
        });
      return () => {
        cancelled = true;
      };
    }
    // The setState calls live in the continuation, not the effect body.
    fetchPermissions()
      .then((result) => {
        if (!cancelled) apply(result);
      })
      .catch(() => {
        if (!cancelled) apply(null);
      });
    return () => {
      cancelled = true;
    };
  }, [status, session?.user?.id, apply, initial]);

  // Live updates: when the stamp moves, refetch. This is what makes a
  // permission change apply to a user who is already signed in.
  useEffect(() => {
    if (status !== "authenticated" || !backgroundTasksEnabled) return;
    const timer = setInterval(() => {
      fetch("/api/permissions/stamp", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then(async (body: { stamp: string } | null) => {
          if (!body?.stamp || body.stamp === stampRef.current) return;
          await load();
          // A page the user can no longer open must not stay on screen.
          router.refresh();
        })
        .catch(() => {
          /* offline or server restarting — try again next tick */
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [status, backgroundTasksEnabled, load, router]);

  const value = useMemo<PermissionsContextValue>(() => {
    const fullAccess = isIrreducibleRole(state.roleKey);
    return {
      ...state,
      ready,
      // Same rule as the server's canViewPage: a page whose view action is
      // withheld is not shown, so the sidebar and the screen agree.
      can: (page) => {
        if (fullAccess) return true;
        if (!state.pages.has(page)) return false;
        const hasActionsForPage = [...state.actions].some((key) => key.startsWith(`${page}:`));
        return !hasActionsForPage || state.actions.has(`${page}:view`);
      },
      canAct: (page, action) => {
        if (fullAccess) return true;
        // A control inside a hidden page is unreachable anyway.
        if (!state.pages.has(page)) return false;
        return state.actions.has(`${page}:${action}`);
      },
      refresh: load,
    };
  }, [state, ready, load]);

  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>;
}

export function usePermissions(): PermissionsContextValue {
  return useContext(PermissionsContext);
}
