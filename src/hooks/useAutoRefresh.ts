"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { dataChangeAffects, subscribeDataChanged, type DataEntity } from "@/lib/data-events";
import { clientExceptionInfo, publishError } from "@/lib/client-errors";
import { useBackgroundTasksEnabled } from "@/components/BackgroundTasksProvider";

interface UseAutoRefreshOptions {
  /** Batch rapid events into a single refresh. */
  debounceMs?: number;
  /** Don't refetch for this long after a completed refresh (dedupes a page's own mutations). */
  skipAfterMs?: number;
  /** Refetch when the tab becomes visible again (cross-tab freshness). */
  focus?: boolean;
  /** Load once on mount through the same deduped path as every other refresh. */
  immediate?: boolean;
}

/**
 * Keeps a page's data current with near-zero server load:
 * - Refreshes when related entities change elsewhere in the same tab (event bus).
 * - Refreshes when the user returns to the tab/window.
 * - Never polls on an interval.
 *
 * The returned `refresh` is the single entry point for manual refreshes
 * (RefreshButton) and for mutation handlers, so concurrent requests are
 * deduped and the `refreshing` spinner is shared.
 */
export function useAutoRefresh(
  refreshFn: () => Promise<void> | void,
  entities: DataEntity[],
  options: UseAutoRefreshOptions = {}
) {
  const { debounceMs = 400, skipAfterMs = 2000, focus = true, immediate = false } = options;
  const backgroundTasksEnabled = useBackgroundTasksEnabled();
  const [refreshing, setRefreshing] = useState(false);
  const state = useRef({ running: false, pending: false, lastDoneAt: 0 });
  const fnRef = useRef(refreshFn);
  useEffect(() => {
    fnRef.current = refreshFn;
  }, [refreshFn]);

  // `run` and `refresh` are referentially stable, so a page can safely list
  // `refresh` in a `useEffect` dependency list: the mount fetch runs once
  // instead of on every render. The queued re-run goes through `runRef`
  // because `run` cannot reference itself inside its own `useCallback`.
  const run = useCallback(async () => {
    if (state.current.running) {
      state.current.pending = true;
      return;
    }
    state.current.running = true;
    // Mark the start, not the end: a page's own notifyDataChanged() arrives while
    // this refresh is still running and must not schedule a second identical one.
    state.current.lastDoneAt = Date.now();
    setRefreshing(true);
    try {
      await fnRef.current();
    } catch (error) {
      // A rejected refresh must never escape into window.onunhandledrejection.
      // Errors already turned into a report by apiFetch are not reported twice.
      const reported = error && typeof error === "object" && "reported" in error && error.reported;
      if (!reported) publishError(clientExceptionInfo(error, "autorefresh"));
    } finally {
      state.current.running = false;
      state.current.lastDoneAt = Date.now();
      setRefreshing(false);
      if (state.current.pending) {
        state.current.pending = false;
        void runRef.current();
      }
    }
  }, []);

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const didInitialLoad = useRef(false);
  useEffect(() => {
    if (!immediate || didInitialLoad.current) return;
    didInitialLoad.current = true;
    void Promise.resolve().then(() => runRef.current());
  }, [immediate]);

  /**
   * A mutation that just succeeded must land on screen, not behind the
   * freshness window the passive paths use. `refresh({ force: true })` clears
   * that window before running, so the row the user just changed is re-read.
   * Only success handlers pass it — polling and mount stay on the plain call.
   */
  const refresh = useCallback((options?: { force?: boolean }) => {
    if (options?.force) state.current.lastDoneAt = 0;
    void runRef.current();
  }, []);

  const entitiesKey = entities.join(",");
  const mayRefresh = useCallback(
    () => Date.now() - state.current.lastDoneAt >= skipAfterMs,
    [skipAfterMs]
  );

  useEffect(() => {
    let debounceTimer: number | undefined;

    const onVisible = () => {
      if (document.visibilityState === "visible" && mayRefresh()) void runRef.current();
    };

    const subscribedEntities = entitiesKey.split(",") as DataEntity[];
    const unsubscribe = subscribeDataChanged((evEntities) => {
      if (!dataChangeAffects(evEntities, subscribedEntities)) return;
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        void runRef.current();
      }, debounceMs);
    });

    if (focus && backgroundTasksEnabled) {
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", onVisible);
    }

    return () => {
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
      unsubscribe();
      if (focus && backgroundTasksEnabled) {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", onVisible);
      }
    };
  }, [backgroundTasksEnabled, entitiesKey, debounceMs, focus, mayRefresh]);

  return { refresh, refreshing };
}
