import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { currentAuditActor, currentAuditTx, isExplicitlyAudited } from "@/lib/audit-context";
import { shortCacheClear } from "@/lib/short-cache";
import { captureDbFailure } from "@/lib/error-capture";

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

/** The parts of the open transaction the audit hook needs. */
type AuditTxClient = {
  auditLog?: { create: (a: unknown) => Promise<unknown> };
} & Record<string, { findFirst?: (a: unknown) => Promise<unknown> } | undefined>;

function baseClient() {
  return globalForPrisma.prisma || createPrismaClient();
}


/**
 * Some entities carry no company column of their own — a counter reading and a
 * copier test are about a machine and a customer, and the company is theirs.
 * The log used to write those rows with an empty company, which made the
 * company filter on the audit page lie. The row's own relation answers first.
 */
async function relatedCompanyId(
  model: string,
  row: unknown,
): Promise<string | null> {
  const source = row as { machineId?: unknown; customerId?: unknown } | null;
  if (!source) return null;
  try {
    if (model === "MeterReading" && typeof source.machineId === "string") {
      const machine = await baseClient().machine.findUnique({
        where: { id: source.machineId },
        select: { companyId: true },
      });
      return machine?.companyId ?? null;
    }
    if (model === "CopierTest" && typeof source.customerId === "string") {
      const customer = await baseClient().customer.findUnique({
        where: { id: source.customerId },
        select: { companyId: true },
      });
      return customer?.companyId ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * A failed database call inside a route that catches its own errors never
 * reached /error-reports: the shared wrapper only sees errors that bubble past
 * the handler. Every Prisma failure is reported here instead, so the error page
 * shows what actually broke whatever the route does with the error.
 */

/**
 * Record what failed, and nothing else. Writing the report here made every
 * handled refusal look like a broken server, because the database layer runs
 * before the route decides how to answer. The API boundary reads this capture
 * only when the request really fails.
 */
function captureFailure(model: string | undefined, operation: string, error: unknown): void {
  const code = (error as { code?: unknown })?.code;
  const name = (error as { name?: unknown })?.name;
  const message = error instanceof Error ? error.message : String(error);
  captureDbFailure({
    path: `prisma.${model || "unknown"}.${operation}`,
    code: typeof code === "string" && code.trim() ? code.trim() : typeof name === "string" ? name : "DB_ERROR",
    details: message.slice(0, 1900),
  });
}

async function runOperation(
  this: unknown,
  { model: rawModel, operation, args, query }: { model?: string; operation: string; args: unknown; query: (a: unknown) => Promise<unknown> },
) {
  const model = rawModel ?? "";
        const isWrite = ["create", "createMany", "update", "updateMany", "delete", "deleteMany", "upsert"].includes(operation);
        const actor = currentAuditActor();
        if (!isWrite || AUDIT_SKIP.has(model)) return query(args);
        // A money route already logs this entity inside its own transaction.
        if (isExplicitlyAudited(model)) return query(args);
        // Inside an interactive transaction the row is written through that same
        // transaction: it commits with the change and disappears with a rollback.
        // Skipping the write there left whole routes unaudited — a user promoted
        // to accountant, a workshop entry confirmed and a customer deleted all
        // left no trace — because those routes wrap their writes in
        // auditTransaction and only money paths call recordAudit themselves.
        const auditTx = currentAuditTx<AuditTxClient>();
        const auditReader = (auditTx ?? baseClient()) as unknown as Record<string, { findFirst?: (a: unknown) => Promise<unknown> }>;

        // The row as it stands before the change: the log's "before" side, and
        // for a delete the only copy left once the row is gone.
        let before: unknown = null;
        let entityId: string | null = null;
        // A bulk delete used to leave the log with nothing at all: no id, no
        // snapshot, so the row read «حذف — —» and an auditor could not tell what
        // was removed. The matching rows are read first and kept as the
        // snapshot, capped so one sweep cannot write a novel.
        if (operation === "deleteMany") {
          try {
            const delegate = (auditTx ?? baseClient()) as unknown as Record<string, { findMany?: (a: unknown) => Promise<unknown[]> }>;
            const found = delegate?.[model]?.findMany
              ? await delegate[model].findMany({ where: (args as { where?: unknown }).where, take: 20 })
              : [];
            if (Array.isArray(found) && found.length) {
              before = {
                deletedRecords: found.map((row) => {
                  const record = row as Record<string, unknown>;
                  return record;
                }),
              };
              // One row removed by a bulk delete is still one identifiable row:
              // the log carries its id, so «حذف — —» stops being the answer to
              // "which record went".
              const only = found.length === 1 ? (found[0] as { id?: unknown }) : null;
              if (only && typeof only.id === "string") entityId = only.id;
            }
          } catch {
            before = null;
          }
        }
        if (operation === "update" || operation === "delete") {
          try {
            const delegate = auditReader[model];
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
        // A write makes any cached read stale; drop them all rather than serve
        // numbers the user just changed.
        shortCacheClear();
        const after = operation === "create" || operation === "update" || operation === "upsert" ? result : null;
        if (!entityId && after && typeof after === "object" && "id" in (after as Record<string, unknown>)) {
          entityId = String((after as { id?: string }).id ?? "");
        }

        const action = operation === "create" || operation === "createMany" ? "CREATE"
          : operation === "delete" || operation === "deleteMany" ? "DELETE"
          : "UPDATE";

        try {
          // Written through the extension's own context. Measured, not assumed:
          // this row does NOT join the caller's transaction — a write that rolls
          // back still leaves its log row. Money paths therefore log explicitly
          // with recordAudit(tx, …) inside their own transaction, and mark those
          // entities in the audit store so this hook does not log them twice.
          const context = Prisma.getExtensionContext(this) as unknown as {
            auditLog?: { create: (a: unknown) => Promise<unknown> };
          };
          const writer = (auditTx?.auditLog
            ?? context?.auditLog
            ?? (baseClient() as unknown as { auditLog: { create: (a: unknown) => Promise<unknown> } }).auditLog) as {
            create: (a: unknown) => Promise<unknown>;
          };
          await writer.create({
            data: {
              actorId: actor?.id ?? null,
              actorName: actor?.name ?? null,
              actorRole: actor?.role ?? null,
              // The row names its company; the actor only answers when it cannot.
              companyId:
                (typeof (after as { companyId?: unknown } | null)?.companyId === "string" && (after as { companyId?: string }).companyId)
                || (typeof (before as { companyId?: unknown } | null)?.companyId === "string" && (before as { companyId?: string }).companyId)
                || (await relatedCompanyId(model, after ?? before))
                || actor?.companyId
                || null,
              entity: model,
              entityId,
              action,
              screen: actor?.screen ?? null,
              before: before ? (redact(before) as object) : undefined,
              after: after ? (redact(after) as object) : undefined,
              changedFields: changedFields(before, after) ?? undefined,
            },
          });
        } catch (error) {
          // A logging failure must never lose the business change the user made.
          // It is loud in the server log so it cannot go unnoticed.
          console.error("[audit] failed to write audit row", model, operation, error);
        }
        return result;
}

const audited = baseClient().$extends({
  query: {
    $allModels: {
      async $allOperations(this: unknown, params: { model?: string; operation: string; args: unknown; query: (a: unknown) => Promise<unknown> }) {
        try {
          return await runOperation.call(this, params);
        } catch (error) {
          captureFailure(params.model, params.operation, error);
          throw error;
        }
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
