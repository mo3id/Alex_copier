import { NextResponse } from "next/server";
import { getErrorDefinition } from "./error-catalog";
import { runWithAuditStore } from "./audit-context";
import { errorMessage } from "./prisma-errors";

/**
 * Server-side error envelope used by every API route.
 *
 * Rules:
 * - The browser never receives a stack trace, SQL, file paths or internal names.
 * - Every failure carries: a stable `code`, a bilingual detailed message, a
 *   `requestId` for support, and an actionable hint in both languages.
 * - `error` stays as the Arabic message for backward compatibility with older
 *   client code that only reads `data.error`.
 */
export interface ApiErrorBody {
  error: string;
  code: string;
  status: number;
  requestId: string;
  messageAr: string;
  messageEn: string;
  hintAr?: string;
  hintEn?: string;
  fieldErrors?: Record<string, string>;
}

export interface ApiErrorOptions {
  ar?: string;
  en?: string;
  status?: number;
  hintAr?: string;
  hintEn?: string;
  fieldErrors?: Record<string, string>;
}

export function createRequestId(): string {
  try {
    return globalThis.crypto?.randomUUID?.() ?? `err-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  } catch {
    return `err-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

export function buildApiError(code: string, options: ApiErrorOptions = {}): ApiErrorBody {
  const definition = getErrorDefinition(code);
  const messageAr = options.ar?.trim() || definition.ar;
  const messageEn = options.en?.trim() || definition.en;
  return {
    error: messageAr,
    code,
    status: options.status ?? definition.status,
    requestId: createRequestId(),
    messageAr,
    messageEn,
    ...(options.hintAr || definition.hintAr ? { hintAr: options.hintAr || definition.hintAr } : {}),
    ...(options.hintEn || definition.hintEn ? { hintEn: options.hintEn || definition.hintEn } : {}),
    ...(options.fieldErrors ? { fieldErrors: options.fieldErrors } : {}),
  };
}

/** Return a standard JSON error response from any route. */
export function apiError(code: string, options?: ApiErrorOptions): NextResponse {
  const body = buildApiError(code, options);
  return NextResponse.json(body, { status: body.status });
}

/**
 * The two answers a guard can give: signed out, or signed in without the right.
 * Both come from the catalogue, so a screen that shows the server's message
 * shows Arabic instead of "Forbidden" or "Unauthorized".
 */
export function authFailure(authed: unknown): NextResponse {
  return apiError(authed ? "FORBIDDEN" : "UNAUTHORIZED");
}

function codeFromError(error: unknown): string {
  if (error && typeof error === "object") {
    const name = (error as { name?: unknown }).name;
    if (name === "PrismaClientValidationError") return "VALIDATION_FAILED";
  }
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.trim()) return code.trim();
  }
  const message = errorMessage(error, "");
  const match = message.match(/\b(P\d{4}|[A-Z][A-Z0-9_]{4,})\b/);
  return match?.[1] || "INTERNAL_ERROR";
}

/** Convenience: turn a caught error into a ready HTTP response. */
export function errorResponse(error: unknown): NextResponse {
  const body = normalizeError(error);
  console.error(`[api-error] ${body.requestId} ${body.code}`, error);
  return NextResponse.json(body, { status: body.status });
}

/**
 * The name of a field the record does not have, when that is what went wrong.
 *
 * A screen that sends a field the schema lost used to get «تعذر التعديل» (or a
 * bare 500) with no way to tell which field. Prisma names it in its own English
 * message; this pulls that name out so the answer can name it too.
 */
export function unknownFieldName(error: unknown): string | null {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message) return null;
  const name = error && typeof error === "object" ? (error as { name?: unknown }).name : null;
  if (name !== "PrismaClientValidationError" && !/Unknown (argument|field)/i.test(message)) return null;
  const match = /Unknown (?:argument|field) `([^`]+)`/i.exec(message);
  return match?.[1] ?? null;
}

/** The 400 an unknown field deserves, naming the field. */
export function unknownFieldBody(field: string, requestId = createRequestId()): ApiErrorBody {
  const ar = `الحقل «${field}» مش موجود في هذا السجل، فمش ممكن حفظه.`;
  const en = `The field "${field}" does not exist on this record, so it cannot be saved.`;
  return {
    error: ar,
    code: "UNKNOWN_FIELD",
    status: 400,
    requestId,
    messageAr: ar,
    messageEn: en,
    hintAr: "شيل الحقل من الطلب، أو ضيفه للسجل الأول.",
    hintEn: "Remove the field from the request, or add it to the record first.",
    fieldErrors: { [field]: ar },
  };
}

/** Convert any thrown value into a safe, detailed, bilingual envelope. */
export function normalizeError(error: unknown): ApiErrorBody {
  const field = unknownFieldName(error);
  if (field) return unknownFieldBody(field);
  const rawCode = codeFromError(error);
  const definition = getErrorDefinition(rawCode);
  // Never echo the raw thrown message: Prisma/driver text is English, can carry
  // SQL or file paths, and would break the Arabic-first promise. The catalogue
  // already has a detailed bilingual message for every code we understand.
  return {
    error: definition.ar,
    code: rawCode,
    status: definition.status,
    requestId: createRequestId(),
    messageAr: definition.ar,
    messageEn: definition.en,
    ...(definition.hintAr ? { hintAr: definition.hintAr } : {}),
    ...(definition.hintEn ? { hintEn: definition.hintEn } : {}),
  };
}

const REPORT_TIMEOUT_MS = 1500;

/**
 * Store an unexpected server failure in /error-reports so support can see the
 * page, the reason code and the request id without the user having to copy
 * anything (T14). Reporting must never break the response, so every failure
 * here is swallowed and the write is bounded in time.
 */
async function persistErrorReport(body: ApiErrorBody, path: string, action: string): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const { prisma } = await import("./prisma");
    await prisma.errorReport.create({
      data: {
        code: body.code,
        messageAr: body.messageAr,
        messageEn: body.messageEn,
        hintAr: body.hintAr,
        hintEn: body.hintEn,
        requestId: body.requestId,
        path,
        action,
        details: `تسجيل تلقائي — ${action} ${path}`,
      },
    });
  } catch {
    // Never let the report itself fail the request.
  }
}

/**
 * Wrap a Next.js route handler so an unexpected exception becomes a clean
 * bilingual error instead of Next's generic HTML 500 page.
 */
/** A 400 response when the request body is not JSON, or null when it is fine. */
async function malformedJsonBody(request: Request | undefined): Promise<NextResponse | null> {
  if (!request || typeof request.clone !== "function") return null;
  const method = (request.method || "").toUpperCase();
  if (method !== "POST" && method !== "PUT" && method !== "PATCH") return null;
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("json")) return null;
  const raw = await request.clone().text();
  if (!raw.trim()) return null;
  try {
    JSON.parse(raw);
    return null;
  } catch {
    return NextResponse.json(buildApiError("INVALID_JSON"), { status: 400 });
  }
}

export function withApiErrors<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response> | Response,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    // A body that is not JSON at all is the caller's mistake, so it deserves a
    // 400 with an Arabic message — not the route's own catch-all turning it into
    // «تعذرت الإضافة» 500 and an error report. Checked here, before the handler
    // runs, so every route gets the same answer without repeating the check.
    const malformed = await malformedJsonBody(args[0] as Request | undefined);
    if (malformed) return malformed;
    try {
      // Every API request runs inside an audit store, so the guard can stamp the
      // actor and every write below it is attributed without threading it down.
      return await runWithAuditStore(() => handler(...args));
    } catch (error) {
      let body = normalizeError(error);
      const first = args[0] as { url?: string; method?: string } | undefined;
      const path = first?.url ? new URL(first.url, "http://localhost").pathname : "unknown";
      const method = first?.method ?? "GET";
      // A delete has nothing to save: telling the user «لم يتم حفظ أي تغييرات»
      // on a DELETE reads as if their edit was lost. Say the record is still
      // there instead.
      if (method === "DELETE" && (body.code === "INTERNAL_ERROR" || body.code === "UNEXPECTED")) {
        body = { ...buildApiError("DELETE_FAILED"), requestId: body.requestId };
      }
      console.error(`[api-error] ${body.requestId} ${body.code} ${path}`, error);
      if (body.status >= 500) {
        await Promise.race([
          persistErrorReport(body, path, method),
          new Promise<void>((resolve) => setTimeout(resolve, REPORT_TIMEOUT_MS)),
        ]);
      }
      return NextResponse.json(body, { status: body.status });
    }
  };
}
