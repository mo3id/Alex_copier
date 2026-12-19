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

/** Set the actor for the rest of the current request. */
export function setAuditActor(actor: AuditActor): void {
  storage.enterWith(actor);
}

export function currentAuditActor(): AuditActor | null {
  return storage.getStore() ?? null;
}
