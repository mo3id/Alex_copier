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
