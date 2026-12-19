import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { bufferAuditRow, currentAuditActor, isExplicitlyAudited, runWithAuditBuffer } from "@/lib/audit-context";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  return new PrismaClient({ adapter });
}

/**
 * Fields that must never reach the log, whatever they are called. A password
 * hash is still a secret: it is stored as a hash precisely so nobody reads it.
 */
const SECRET_KEY = /pass(word)?|passcode|secret|token|hash|otp|pin\b|cvv|cvc|card.?number|api.?key|private.?key/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SECRET_KEY.test(key) ? "[redacted]" : redact(item, depth + 1);
  }
  return out;
}

function changedFields(before: unknown, after: unknown): string[] | null {
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return null;
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const changed: string[] = [];
  for (const key of keys) {
    const bv = JSON.stringify(b[key] ?? null);
    const av = JSON.stringify(a[key] ?? null);
    if (bv !== av) changed.push(key);
  }
  return changed;
}

/** Models that are never logged: the log itself, and pure counters. */
const AUDIT_SKIP = new Set(["AuditLog"]);

function baseClient() {
  return globalForPrisma.prisma || createPrismaClient();
}

const audited = baseClient().$extends({
  client: {
    // A transaction writes the queued log rows itself, as its last step. They
    // commit with the change or vanish with the rollback.
    $transaction(this: unknown, arg: unknown, options?: unknown) {
      const client = Prisma.getExtensionContext(this) as unknown as {
        $transaction: (a: unknown, o?: unknown) => Promise<unknown>;
      };
      if (typeof arg !== "function") return client.$transaction(arg, options);
      return client.$transaction(async (tx: unknown) => {
        const { result, rows } = await runWithAuditBuffer(() => (arg as (t: unknown) => Promise<unknown>)(tx));
        const writer = tx as { auditLog: { create: (a: unknown) => Promise<unknown> } };
        for (const row of rows) await writer.auditLog.create(row);
        return result;
      }, options);
    },
  },
  query: {
    $allModels: {
      async $allOperations(this: unknown, { model, operation, args, query }) {
        const isWrite = ["create", "createMany", "update", "updateMany", "delete", "deleteMany", "upsert"].includes(operation);
        const actor = currentAuditActor();
        if (!isWrite || AUDIT_SKIP.has(model)) return query(args);
        // A money route already logs this entity inside its own transaction.
        if (isExplicitlyAudited(model)) return query(args);

        // The row as it stands before the change: the log's "before" side, and
        // for a delete the only copy left once the row is gone.
        let before: unknown = null;
        let entityId: string | null = null;
        if (operation === "update" || operation === "delete") {
          try {
            const delegate = (baseClient() as unknown as Record<string, { findFirst?: (a: unknown) => Promise<unknown> }>)[model];
            const found = delegate?.findFirst ? await delegate.findFirst({ where: (args as { where?: unknown }).where }) : null;
            if (found) {
              before = found;
              entityId = String((found as { id?: string }).id ?? "");
            }
          } catch {
            before = null;
          }
        }

        const result = await query(args);
        const after = operation === "create" || operation === "update" || operation === "upsert" ? result : null;
        if (!entityId && after && typeof after === "object" && "id" in (after as Record<string, unknown>)) {
          entityId = String((after as { id?: string }).id ?? "");
        }

        const action = operation === "create" || operation === "createMany" ? "CREATE"
          : operation === "delete" || operation === "deleteMany" ? "DELETE"
          : "UPDATE";

        const row = {
            data: {
              actorId: actor?.id ?? null,
              actorName: actor?.name ?? null,
              actorRole: actor?.role ?? null,
              companyId: actor?.companyId ?? null,
              entity: model,
              entityId,
              action,
              screen: actor?.screen ?? null,
              before: before ? (redact(before) as object) : undefined,
              after: after ? (redact(after) as object) : undefined,
              changedFields: changedFields(before, after) ?? undefined,
            },
        };

        // Inside a transaction the row is queued and written by that transaction
        // just before it commits (see $transaction below), so a rollback leaves
        // no log row. Outside one there is nothing to be atomic with, so it is
        // written immediately.
        if (bufferAuditRow(row)) return result;
        try {
          await (baseClient() as unknown as { auditLog: { create: (a: unknown) => Promise<unknown> } }).auditLog.create(row);
        } catch (error) {
          // A logging failure must never lose the business change the user made.
          // It is loud in the server log so it cannot go unnoticed.
          console.error("[audit] failed to write audit row", model, operation, error);
        }
        return result;
      },
    },
  },
});

// Typed as the plain client on purpose: every call site expects PrismaClient or
// TransactionClient, and the extension changes behaviour, not the surface.
export const prisma = audited as unknown as PrismaClient;

// Cached in production too, not only in development. Without this every cold
// serverless instance built its own client and its own connection pool, so a
// request paid for a fresh TCP and TLS handshake to the database before it read
// anything. The instance is reused for as long as the process lives, which is
// exactly what the pool is for.
globalForPrisma.prisma = prisma;
