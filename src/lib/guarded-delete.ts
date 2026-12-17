import { NextResponse } from "next/server";

/**
 * One shape for every guarded delete in the system.
 *
 * A guarded delete is the answer to "this row carries history": the row is not
 * erased silently, the person has to say why, the reason is kept, and the
 * effect is reversed. Before this module each screen and route wrote that shape
 * again, so the refusals differed, the audit rows drifted apart and a new
 * entity meant another copy. Everything shared lives here; the money-moving
 * reversal itself still runs in the caller's own transaction.
 */

/** Shortest reason accepted. Three characters stops "x" and a stray space. */
export const GUARDED_DELETE_MIN_REASON = 3;

export type DeleteReasonResult =
  | { ok: true; reason: string }
  | { ok: false; response: NextResponse };

/** Read the reason from a JSON body or a query string, the same way everywhere. */
export function readDeleteReason(
  request: Request,
  body?: unknown,
): string {
  const fromBody = (body as { reason?: unknown } | null | undefined)?.reason;
  if (typeof fromBody === "string" && fromBody.trim()) return fromBody.trim();
  try {
    return (new URL(request.url).searchParams.get("reason") || "").trim();
  } catch {
    return "";
  }
}

/** The single refusal every guarded delete answers with. */
export function requireDeleteReason(reason: string | null | undefined): DeleteReasonResult {
  const trimmed = (reason || "").trim();
  if (trimmed.length < GUARDED_DELETE_MIN_REASON) {
    return { ok: false, response: guardedDeleteRefusal() };
  }
  return { ok: true, reason: trimmed };
}

export function guardedDeleteRefusal() {
  return NextResponse.json(
    { error: "سبب الحذف مطلوب", code: "DELETE_REASON_REQUIRED" },
    { status: 400 },
  );
}

/** A refusal that is not about the reason: the row is in use, has history, etc. */
export function guardedDeleteBlocked(
  message: string,
  code: string,
  status = 409,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json({ error: message, code, ...(extra ?? {}) }, { status });
}

export const GUARDED_DELETE_NOT_FOUND_CODE = "NOT_FOUND";

export function guardedDeleteNotFound(message = "السجل غير موجود", code = GUARDED_DELETE_NOT_FOUND_CODE) {
  return NextResponse.json({ error: message, code }, { status: 404 });
}

type AuditClient = {
  approvalLog: { create: (args: unknown) => Promise<unknown> };
};

/**
 * Write the one audit row every guarded delete leaves behind. It never throws:
 * losing the audit row must not undo a delete that already happened, and the
 * caller has already validated the reason by this point.
 */
export async function writeDeleteAudit(
  tx: unknown,
  entry: {
    userId: string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string;
    details?: string;
  },
): Promise<void> {
  const client = tx as AuditClient;
  if (!client?.approvalLog?.create) return;
  const notes = entry.details ? `${entry.reason} (${entry.details})` : entry.reason;
  await client.approvalLog
    .create({
      data: {
        userId: entry.userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        notes,
      },
    })
    .catch(() => undefined);
}

/**
 * Run a guarded delete inside one transaction: the work and its audit row
 * commit together, with a timeout that is generous enough for a reversal that
 * touches several tables but still bounded.
 */
export async function runGuardedDelete<Tx, T>(
  prismaClient: {
    $transaction: (
      fn: (tx: Tx) => Promise<T>,
      options?: { timeout?: number; maxWait?: number },
    ) => Promise<T>;
  },
  work: (tx: Tx) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  return prismaClient.$transaction(work, {
    timeout: options?.timeout ?? 30_000,
    maxWait: options?.maxWait ?? 10_000,
  });
}
