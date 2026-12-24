import { NextResponse } from "next/server";
import { readCapturedDbFailures, runWithErrorCapture, type CapturedDbFailure } from "@/lib/error-capture";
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

/**
 * The record type a foreign-key refusal is really about, in Arabic.
 *
 * Prisma names the constraint (`SalesOrder_customerId_fkey`) but never in words
 * a person reads. A delete that is refused because an invoice still points at
 * the customer has to say "أوامر بيع", not "بيانات أخرى" — otherwise the person
 * is left guessing what to remove first.
 */
const FK_RELATION_LABELS: Record<string, string> = {
  SalesOrder: "أوامر بيع",
  SalesOrderItem: "بنود أوامر البيع",
  PurchaseOrder: "أوامر شراء",
  PurchaseOrderItem: "بنود أوامر الشراء",
  ServiceRequest: "طلبات صيانة",
  Contract: "عقود",
  Machine: "ماكينات",
  MachineReading: "قراءات ماكينات",
  MachineReplacement: "استبدال ماكينات",
  TreasuryTransaction: "سندات خزينة",
  Settlement: "تسويات",
  CustomerLedger: "حركات حساب العميل",
  CustomerPayment: "دفعات عملاء",
  CustomerLocation: "عناوين العملاء",
  CustomerStatementToken: "لينكات كشوف العملاء",
  SupplierPayment: "دفعات موردين",
  WarehouseInventory: "أرصدة المخزون",
  StockMovement: "حركات المخزون",
  ReturnTransaction: "مرتجعات",
  JournalEntry: "قيود اليومية",
  JournalEntryItem: "سطور قيود اليومية",
  OpeningBalanceLine: "سطور الرصيد الافتتاحي",
  Product: "أصناف",
  Employee: "موظفين",
  User: "مستخدمين",
  Expense: "مصروفات",
  Advance: "سلف",
  Loan: "قروض",
  Attendance: "حضور",
  Leave: "إجازات",
  Bonus: "مكافآت",
  Penalty: "جزاءات",
  PayrollRun: "مسير رواتب",
  InvestorDistribution: "توزيعات مستثمرين",
  InvestorProfit: "أرباح مستثمرين",
  JobTitle: "مسميات وظيفية",
  Department: "إدارات",
  WorkshopMovement: "حركات الورشة",
  WorkshopDaily: "يوميات الورشة",
  TestRecord: "اختبارات",
  AccountingRoleMap: "أدوار محاسبية مربوطة",
  Account: "حسابات",
};

/** The record type behind a foreign-key failure, when Prisma names it. */
export function foreignKeyRelation(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const meta = (error as { meta?: unknown }).meta;
  const fieldName =
    meta && typeof meta === "object" ? (meta as { field_name?: unknown; constraint?: unknown }).field_name : null;
  if (typeof fieldName !== "string" || !fieldName) return null;
  // `SalesOrder_customerId_fkey` -> `SalesOrder`
  const model = fieldName.split("_")[0];
  if (!model) return null;
  return FK_RELATION_LABELS[model] ?? null;
}

/**
 * The answer a failed delete owes the screen.
 *
 * A delete that cannot go through must say why in Arabic and name the record
 * type holding it: a constraint the user cannot see is a delete button that
 * does nothing. Anything the catalogue understands (a foreign key, a missing
 * row, a timeout) is answered from it; only an unknown fault falls back to the
 * generic line, and even that one says the record is still there.
 */
export function deleteFailureResponse(error: unknown): NextResponse {
  const body = normalizeError(error);
  if (body.code !== "INTERNAL_ERROR" && body.code !== "UNEXPECTED" && body.code !== "VALIDATION_FAILED") {
    return NextResponse.json(body, { status: body.status });
  }
  const fallback = {
    error: "تعذر الحذف. السجل ما زال موجوداً.",
    code: "DELETE_FAILED",
    status: 500,
    requestId: body.requestId,
    messageAr: "تعذر الحذف. السجل ما زال موجوداً.",
    messageEn: "The delete did not go through. The record is still there.",
    hintAr: "أعد المحاولة. لو تكرر، ابعت رقم المتابعة من نافذة تفاصيل الخطأ.",
    hintEn: "Retry. If it repeats, send the reference number from the error dialog.",
  };
  console.error(`[api-error] ${body.requestId} DELETE_FAILED`, error);
  return NextResponse.json(fallback, { status: 500 });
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
  const relation = rawCode === "P2003" ? foreignKeyRelation(error) : null;
  const ar = relation
    ? `مش ممكن تتم العملية لأن السجل مرتبط بـ${relation}. شيل الارتباط الأول (أو أرشفه) وبعدين أعد المحاولة.`
    : definition.ar;
  return {
    error: ar,
    code: rawCode,
    status: definition.status,
    requestId: createRequestId(),
    messageAr: ar,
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
// Codes that mean "the caller asked for something the rules do not allow". They
// are answers, not faults, so they are stored apart and stay out of the fault
// list. Anything not named here is treated as a fault when it reaches the
// boundary with a 5xx.
const EXPECTED_REFUSAL_CODES = new Set([
  "PERIOD_LOCKED",
  "ADVANCE_SETTLED",
  "LOAN_SETTLED",
  "TX_NOT_EDITABLE",
  "ALREADY_REVERSED",
  "TX_DELETED",
  "INSUFFICIENT_BALANCE",
  "COMPANY_REQUIRED",
  "TREASURY_REQUIRED",
  "PAYMENT_METHOD_REQUIRED",
  "INVALID_AMOUNT",
  "INVALID_DATE",
  "DELETE_REASON_REQUIRED",
  "PAYMENT_NOT_FOUND",
  "NOT_FOUND",
  "CROSS_COMPANY_FORBIDDEN",
  "COMPANY_MISMATCH",
  "TREASURY_COMPANY_MISMATCH",
  "BENEFICIARY_MISMATCH",
  "VOUCHER_COMPANY_REQUIRED",
  "EXCEEDS_INVOICE_TOTAL",
  "ADVANCE_CONFIRMATION_REQUIRED",
  "STOCK_CONFIRM_REQUIRED",
  "STOCK_BLOCKED",
  "ZERO_PRICE_CONFIRMATION_REQUIRED",
  "HAS_DISTRIBUTIONS",
  "PERIOD_ALREADY_EXISTS",
  "PAYROLL_NOT_LOCKED",
  "PAYROLL_ALREADY_PAID",
]);

const REFUSAL_DEDUPE_MS = 10 * 60 * 1000;

async function persistErrorReport(
  body: ApiErrorBody,
  path: string,
  action: string,
  kind: "FAULT" | "REFUSAL",
  capturedFailure?: CapturedDbFailure,
): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const { prisma } = await import("./prisma");
    // The database layer knows which query failed; the route only knows it
    // failed. The caller passes the capture from inside the request's own
    // context, so the report names the statement instead of a generic path.
    const captured = kind === "FAULT" ? capturedFailure : undefined;
    // A refusal repeats: a form sent three times with the same missing field is
    // three identical answers. One row per code per screen per ten minutes keeps
    // the inbox readable, and the count of the rest is not worth a wall of rows.
    if (kind === "REFUSAL") {
      const recent = await prisma.errorReport.findFirst({
        where: {
          kind: "REFUSAL",
          code: captured?.code ?? body.code,
          path: captured?.path ?? path,
          createdAt: { gte: new Date(Date.now() - REFUSAL_DEDUPE_MS) },
        },
        select: { id: true },
      });
      if (recent) return;
    }
    await prisma.errorReport.create({
      data: {
        code: captured?.code ?? body.code,
        kind,
        messageAr: body.messageAr,
        messageEn: body.messageEn,
        hintAr: body.hintAr,
        hintEn: body.hintEn,
        requestId: body.requestId,
        path: captured?.path ?? path,
        action,
        details: captured?.details ?? `تسجيل تلقائي — ${action} ${path}`,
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
    // Every API request runs inside an audit store (so writes are attributed)
    // and an error capture (so the database layer can record what failed without
    // deciding anything). Both the answer and the decision to report are made
    // inside that context: a refusal a route handled leaves no trace, and a
    // fault that leaves the route names the statement that broke.
    return await runWithAuditStore(() =>
      runWithErrorCapture(async () => {
        const first = args[0] as { url?: string; method?: string } | undefined;
        const path = first?.url ? new URL(first.url, "http://localhost").pathname : "unknown";
        const method = first?.method ?? "GET";
        try {
          const response = await handler(...args);
          // A route that catches its own failure and answers 500 never throws,
          // so without this the inbox would miss exactly the faults that were
          // handled quietly.
          if (response instanceof Response && response.status >= 500) {
            // The report is what the owner reads afterwards, so it keeps the
            // message the route answered with. A fixed generic line here threw
            // away the reason (a missing account, a refused posting) and left
            // the code next to a text that explained nothing.
            const own = (await response
              .clone()
              .json()
              .catch(() => null)) as { error?: string; message?: string; code?: string; messageAr?: string } | null;
            await Promise.race([
              persistErrorReport(
                {
                  code: own?.code ?? "INTERNAL_ERROR",
                  messageAr: own?.messageAr ?? own?.error ?? own?.message ?? "تعذر تنفيذ العملية على قاعدة البيانات. لم يتم حفظ أي تغييرات.",
                  messageEn: "The operation could not be completed and nothing was saved.",
                  hintAr: "أعد المحاولة. لو تكرر، ابعت البلاغ من نافذة تفاصيل الخطأ.",
                  hintEn: "Retry. If it repeats, send the report from the error dialog.",
                  status: response.status,
                  requestId: "",
                } as ApiErrorBody,
                path,
                method,
                "FAULT",
                readCapturedDbFailures()[0],
              ),
              new Promise<void>((resolve) => setTimeout(resolve, REPORT_TIMEOUT_MS)),
            ]);
          }
          // A refusal is an answer, not a throw: the route returns 409 with a
          // code and nothing reaches the catch below, so «رفض متوقع» stayed
          // empty for ever — the section had no source at all. The answer is
          // read here and stored, so the inbox can show what the system refused
          // and why without the reader having to reproduce it.
          if (response instanceof Response && response.status >= 400 && response.status < 500) {
            const refused = (await response
              .clone()
              .json()
              .catch(() => null)) as { code?: string; error?: string; message?: string; messageAr?: string } | null;
            if (refused?.code && EXPECTED_REFUSAL_CODES.has(refused.code)) {
              await Promise.race([
                persistErrorReport(
                  {
                    code: refused.code,
                    messageAr: refused.messageAr ?? refused.error ?? refused.message ?? "الطلب مرفوض حسب قواعد النظام.",
                    messageEn: "The request was refused by the system rules.",
                    hintAr: "راجع البيانات المطلوبة قبل إعادة المحاولة.",
                    hintEn: "Review the data before retrying.",
                    status: response.status,
                    requestId: "",
                  } as ApiErrorBody,
                  path,
                  method,
                  "REFUSAL",
                  readCapturedDbFailures()[0],
                ),
                new Promise<void>((resolve) => setTimeout(resolve, REPORT_TIMEOUT_MS)),
              ]);
            }
          }
          return response;
        } catch (error) {
          let body = normalizeError(error);
          // A delete has nothing to save: telling the user «لم يتم حفظ أي تغييرات»
          // on a DELETE reads as if their edit was lost. Say the record is still
          // there instead.
          if (method === "DELETE" && (body.code === "INTERNAL_ERROR" || body.code === "UNEXPECTED")) {
            body = { ...buildApiError("DELETE_FAILED"), requestId: body.requestId };
          }
          console.error(`[api-error] ${body.requestId} ${body.code} ${path}`, error);
          const isRefusal = body.status < 500 && EXPECTED_REFUSAL_CODES.has(body.code);
          if (body.status >= 500 || isRefusal) {
            await Promise.race([
              persistErrorReport(
                body,
                path,
                method,
                isRefusal ? "REFUSAL" : "FAULT",
                readCapturedDbFailures()[0],
              ),
              new Promise<void>((resolve) => setTimeout(resolve, REPORT_TIMEOUT_MS)),
            ]);
          }
          return NextResponse.json(body, { status: body.status });
        }
      }),
    );
  };
}
