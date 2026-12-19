/**
 * A tiny in-process cache for expensive read-only payloads.
 *
 * The dashboard and the customer list rebuild the same aggregates on every page
 * load, and most of that work does not need to be second-fresh: an accountant
 * refreshing a page twice in ten seconds is looking at the same numbers. Each
 * entry expires on its own; nothing here is persisted or shared between
 * instances, so a cold instance simply computes once.
 */
type Entry = { value: unknown; expiresAt: number };

const store = new Map<string, Entry>();

/** A test run mocks the database, so nothing here can be invalidated honestly. */
const disabled = process.env.NODE_ENV === "test";

/** Bounded so a long-lived instance cannot grow without limit. */
const MAX_ENTRIES = 200;

export function shortCacheGet<T>(key: string): T | null {
  if (disabled) return null;
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return hit.value as T;
}

export function shortCacheSet(key: string, value: unknown, ttlMs: number): void {
  if (disabled) return;
  if (store.size >= MAX_ENTRIES) {
    // Drop the oldest third rather than the whole cache: the newest entries are
    // the ones a burst of page loads is about to reuse.
    const drop = Math.ceil(MAX_ENTRIES / 3);
    let removed = 0;
    for (const key of store.keys()) {
      store.delete(key);
      if (++removed >= drop) break;
    }
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/** Clears everything: used by tests and by a write that must not be masked. */
export function shortCacheClear(): void {
  store.clear();
}
