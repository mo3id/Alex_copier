import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who is doing the work, for the audit log.
 *
 * The write itself has no idea who called it: a route handler, a server action
 * or a backfill all reach Prisma the same way. The actor is carried in an
 * async-local store that requireAuth fills for the current request, so every
 * write that request makes is attributed without threading a parameter through
 * hundreds of call sites.
 */
export interface AuditActor {
  id?: string | null;
  name?: string | null;
  role?: string | null;
  companyId?: string | null;
  /** The screen the change came from, when the request carried a referer. */
  screen?: string | null;
  /** Entities a money route logs itself inside its transaction. */
  explicit?: string[];
  /** The open interactive transaction, so a log row can join it and roll back with it. */
  tx?: unknown;
}

const storage = new AsyncLocalStorage<AuditActor>();

/**
 * Runs a whole request inside its own store.
 *
 * The actor is only known after the guard runs, which is deeper in the call
 * stack than the handler. An empty store created here is mutated by the guard,
 * so every write the handler makes afterwards — at any depth — sees the actor.
 */
export function runWithAuditStore<T>(fn: () => Promise<T> | T): Promise<T> | T {
  return storage.run({}, fn);
}

/** Set the actor for the rest of the current request. */
export function setAuditActor(actor: AuditActor): void {
  const store = storage.getStore();
  if (store) {
    Object.assign(store, actor);
    return;
  }
  storage.enterWith(actor);
}

export function currentAuditActor(): AuditActor | null {
  return storage.getStore() ?? null;
}

/** Stop the generic hook from logging these entities again in this request. */
export function markExplicitAudit(entities: string[]): void {
  const store = storage.getStore();
  if (!store) return;
  store.explicit = [...(store.explicit ?? []), ...entities];
}

/** The transaction this request is currently inside, if any. */
export function currentAuditTx<T = unknown>(): T | null {
  return (storage.getStore()?.tx as T | undefined) ?? null;
}

/**
 * Runs fn with the transaction registered, so every log row written while it
 * runs goes through the same transaction and disappears if it rolls back.
 */
export async function withAuditTx<Tx, T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  // Without a store the transaction went unregistered, and every log row written
  // inside it fell back to the base client: a transaction that rolled back still
  // left its audit row behind, so the log claimed a delete that never happened.
  // A caller outside a request (a script, a cron) gets a store of its own here.
  if (!storage.getStore()) storage.enterWith({});
  const store = storage.getStore();
  if (!store) return fn();
  const previous = store.tx;
  store.tx = tx;
  try {
    return await fn();
  } finally {
    store.tx = previous;
  }
}

export function isExplicitlyAudited(entity: string): boolean {
  return (storage.getStore()?.explicit ?? []).includes(entity);
}
