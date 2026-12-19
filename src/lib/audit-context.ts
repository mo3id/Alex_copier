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
  /** Rows waiting to be written by the transaction that is running. */
  buffer?: Array<Record<string, unknown>>;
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

/**
 * Runs the body of a transaction with an audit buffer attached: every write the
 * body makes queues its log row here, and the transaction writes them all before
 * it commits, so a rollback leaves no log row and a commit always has one.
 */
export async function runWithAuditBuffer<T>(fn: () => Promise<T>): Promise<{ result: T; rows: Array<Record<string, unknown>> }> {
  const store = storage.getStore();
  const buffer: Array<Record<string, unknown>> = [];
  if (!store) {
    const result = await fn();
    return { result, rows: buffer };
  }
  const previous = store.buffer;
  store.buffer = buffer;
  try {
    const result = await fn();
    return { result, rows: buffer };
  } finally {
    store.buffer = previous;
  }
}

/** Queues a log row for the running transaction, or reports that there is none. */
export function bufferAuditRow(row: Record<string, unknown>): boolean {
  const store = storage.getStore();
  if (!store?.buffer) return false;
  store.buffer.push(row);
  return true;
}

/** Stop the generic hook from logging these entities again in this request. */
export function markExplicitAudit(entities: string[]): void {
  const store = storage.getStore();
  if (!store) return;
  store.explicit = [...(store.explicit ?? []), ...entities];
}

export function isExplicitlyAudited(entity: string): boolean {
  return (storage.getStore()?.explicit ?? []).includes(entity);
}
