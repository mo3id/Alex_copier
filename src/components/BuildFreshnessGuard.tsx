"use client";

import { useEffect } from "react";

/**
 * Keeps an open tab on the build that is actually deployed, without asking the
 * user to do anything.
 *
 * Three things go wrong after a deploy and all three look the same to the person
 * in front of the screen: the tab keeps a shell that references chunks that no
 * longer exist, a dynamic import fails with ChunkLoadError, or the tab sits on a
 * loading screen while the server is already serving something newer. Each one
 * is fixed by reloading once — the only thing to avoid is a reload loop.
 */
const RELOAD_FLAG = "instinct:last-auto-reload";
const BUILD_KEY = "instinct:loaded-build";
const RELOAD_COOLDOWN_MS = 60_000;

function reloadOnce(reason: string) {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) ?? 0);
    if (Date.now() - last < RELOAD_COOLDOWN_MS) return;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
  } catch {
    // Storage blocked: better a single blind reload than a frozen screen.
  }
  void reason;
  window.location.reload();
}

function isStaleChunk(message: string): boolean {
  return (
    message.includes("ChunkLoadError") ||
    message.includes("Loading chunk") ||
    message.includes("Failed to fetch dynamically imported module") ||
    message.includes("Importing a module script failed") ||
    message.includes("error loading dynamically imported module")
  );
}

export default function BuildFreshnessGuard({ build }: { build: string }) {
  useEffect(() => {
    // A worker left behind by an older visit keeps answering from its cache. The
    // app registers none, so anything registered here is stale by definition.
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
        if (registrations.length === 0) return;
        await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        } catch {
          // Nothing cached.
        }
        reloadOnce("stale worker removed");
      });
    }

    const onError = (event: ErrorEvent) => {
      const text = `${event.message ?? ""} ${(event.error as Error | undefined)?.message ?? ""}`;
      if (isStaleChunk(text)) reloadOnce("chunk load failed");
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason as { message?: string; name?: string } | undefined;
      const text = `${reason?.name ?? ""} ${reason?.message ?? ""}`;
      if (isStaleChunk(text)) reloadOnce("dynamic import failed");
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);

    // What this tab loaded, kept for the comparison below.
    try {
      const known = sessionStorage.getItem(BUILD_KEY);
      if (!known) sessionStorage.setItem(BUILD_KEY, build);
    } catch {
      // Storage blocked: the poll still works within this page's lifetime.
    }

    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState === "hidden") return;
      try {
        // Bounded like every other shell request: a version check that hangs must
        // not sit in the tab for ever.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        let res: Response;
        try {
          res = await fetch("/api/version", { cache: "no-store", signal: controller.signal });
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) return;
        const data = (await res.json()) as { build?: string };
        if (data.build && data.build !== build) reloadOnce("new build deployed");
      } catch {
        // Offline or a blip: the next tick tries again.
      }
    };
    const timer = setInterval(() => void check(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [build]);

  return null;
}
