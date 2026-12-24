import type { Prisma } from "@/generated/prisma/client";
import { currentAuditActor, markExplicitAudit, withAuditTx } from "@/lib/audit-context";
import { prisma } from "@/lib/prisma";

/**
 * The audit log for money paths.
 *
 * The generic hook in prisma.ts cannot join the caller's transaction (measured:
 * a write that rolls back still left its log row). Money routes therefore write
 * their own row with recordAudit(tx, …) inside the same transaction, and mark
 * the entity first so the hook does not log the same change twice.
 */
const SECRET_KEY = /pass(word)?|passcode|secret|token|hash|otp|pin\b|cvv|cvc|card.?number|api.?key|private.?key/i;

export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactAuditValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SECRET_KEY.test(key) ? "[redacted]" : redactAuditValue(item, depth + 1);
  }
  return out;
}

export function auditChangedFields(before: unknown, after: unknown): string[] | null {
  // A create has no before: the fields it changed are the fields it set. Without
  // this, every CREATE row carried «—» and the log could not say what was added.
  if (!before && after && typeof after === "object") {
    return Object.keys(after as Record<string, unknown>);
  }
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return null;
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const changed: string[] = [];
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (JSON.stringify(b[key] ?? null) !== JSON.stringify(a[key] ?? null)) changed.push(key);
  }
  return changed;
}

type AuditTx = Prisma.TransactionClient;

export interface AuditEntry {
  entity: string;
  entityId?: string | null;
  /**
   * DELETE_REFUSED is the delete that did not happen: the row carries history,
   * so the log has to say the attempt was made and why it was stopped.
   */
  // REVERSE is an entry that was answered by a reversal entry. It is not a
  // deletion: the entry is still in the ledger, so the log must not say it is
  // gone.
  action: "CREATE" | "UPDATE" | "DELETE" | "DELETE_REFUSED" | "REVERSE";
  before?: unknown;
  after?: unknown;
  /** The company the change belongs to, when the row itself does not carry one. */
  companyId?: string | null;
}

/**
 * The company a change belongs to.
 *
 * The actor is often a group-level manager with no company of their own, so the
 * row is asked first: a row that carries companyId names its company directly.
 * Only when neither the row nor an explicit value answers does the actor's own
 * company apply.
 */
export function resolveAuditCompanyId(...sources: Array<unknown>): string | null {
  for (const source of sources) {
    if (typeof source === "string" && source) return source;
    if (source && typeof source === "object") {
      const value = (source as { companyId?: unknown }).companyId;
      if (typeof value === "string" && value) return value;
    }
  }
  return currentAuditActor()?.companyId ?? null;
}

/**
 * Runs a transaction with its audit rows inside it.
 *
 * Every write the callback makes logs through the same transaction, so a
 * rollback takes the log row with it: the log can never claim a change that did
 * not happen.
 */
export function auditTransaction<T>(
  fn: (tx: AuditTx) => Promise<T>,
  options?: { maxWait?: number; timeout?: number },
): Promise<T> {
  return prisma.$transaction((tx) => withAuditTx(tx, () => fn(tx)), options);
}

/** Marks the entity as logged by the caller for the rest of this request. */
export function claimAudit(...entities: string[]): void {
  markExplicitAudit(entities);
}

/**
 * Writes one row inside the caller's transaction: it commits with the change and
 * disappears with a rollback. Call claimAudit(entity) before the write.
 */
export async function recordAudit(tx: AuditTx, entry: AuditEntry): Promise<void> {
  const actor = currentAuditActor();
  await tx.auditLog.create({
    data: {
      actorId: actor?.id ?? null,
      actorName: actor?.name ?? null,
      actorRole: actor?.role ?? null,
      companyId: entry.companyId ?? resolveAuditCompanyId(entry.after, entry.before),
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      action: entry.action,
      screen: actor?.screen ?? null,
      before: entry.before ? (redactAuditValue(entry.before) as Prisma.InputJsonValue) : undefined,
      after: entry.after ? (redactAuditValue(entry.after) as Prisma.InputJsonValue) : undefined,
      changedFields: (auditChangedFields(entry.before, entry.after) ?? undefined) as Prisma.InputJsonValue,
    },
  });
}

/**
 * Records a journal entry that is about to be reversed, with its number and
 * every line, so the log keeps what the entry said even after the reversal
 * answers it. It is NOT a deletion: nothing in this system removes an entry
 * except the purge, so a row saying DELETE about an entry that is still there
 * makes an auditor distrust the whole log.
 */
export async function auditEntryDeletion(
  tx: Prisma.TransactionClient,
  where: Record<string, unknown>,
  label: string,
): Promise<void> {
  const entries = await tx.journalEntry.findMany({
    where: where as never,
    include: { items: { include: { account: { select: { code: true, name: true } } } } },
  });
  if (!entries.length) return;
  claimAudit("JournalEntry");
  // The entries name their company; without it the log row could not be filtered.
  const entryCompanyId = (entries.find((entry) => entry.companyId)?.companyId) ?? resolveAuditCompanyId(entries[0]);
  await recordAudit(tx, {
    entity: "JournalEntry",
    action: "REVERSE",
    companyId: entryCompanyId,
    before: {
      reason: label,
      entries: entries.map((entry) => ({
        entryNumber: entry.entryNumber,
        date: entry.date,
        description: entry.description,
        referenceType: entry.referenceType,
        referenceId: entry.referenceId,
        lines: entry.items.map((item) => ({
          account: `${item.account.code} ${item.account.name}`,
          debit: item.debit,
          credit: item.credit,
        })),
      })),
    },
  });
}
