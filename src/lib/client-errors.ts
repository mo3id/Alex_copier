"use client";

import { codeForStatus, getErrorDefinition, isKnownError } from "./error-catalog";

export type ErrorLocale = "ar" | "en";
export type ErrorSource = "api" | "client";

export interface ClientErrorInfo {
  code: string;
  messageAr: string;
  messageEn: string;
  hintAr?: string;
  hintEn?: string;
  requestId?: string;
  path?: string;
  action?: string;
  at: string;
  source: ErrorSource;
  details?: string;
}

const DETAIL_EVENT = "app:error-detail";
let currentLocale: ErrorLocale = "ar";

/** Called by I18nProvider so the formatter picks Arabic by default. */
export function setErrorLocale(locale: ErrorLocale) {
  currentLocale = locale;
}
export function getErrorLocale(): ErrorLocale {
  return currentLocale;
}

export function publishError(info: ClientErrorInfo) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ClientErrorInfo>(DETAIL_EVENT, { detail: info }));
}

export function subscribeError(handler: (info: ClientErrorInfo) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => handler((event as CustomEvent<ClientErrorInfo>).detail);
  window.addEventListener(DETAIL_EVENT, listener);
  return () => window.removeEventListener(DETAIL_EVENT, listener);
}

/**
 * Turn any API error body into a detailed, bilingual, reportable object.
 *
 * `status` is the HTTP status of the response. When the body carries no code,
 * the status names the failure (401, 403, 404, 409, 400) instead of collapsing
 * every uncoded response into "unexpected error", which used to throw away the
 * real cause and show a generic line.
 */
export function toClientError(data: unknown, action?: string, status?: number): ClientErrorInfo | null {
  if (!data || typeof data !== "object") {
    if (status && status >= 400) {
      const definition = getErrorDefinition(codeForStatus(status));
      return {
        code: codeForStatus(status),
        messageAr: definition.ar,
        messageEn: definition.en,
        hintAr: definition.hintAr,
        hintEn: definition.hintEn,
        path: typeof window === "undefined" ? undefined : window.location.pathname,
        action,
        at: new Date().toISOString(),
        source: "api",
      };
    }
    return null;
  }
  const body = data as Record<string, unknown>;
  const hasCode = typeof body.code === "string" && body.code.trim() !== "";
  const code = hasCode ? (body.code as string).trim() : codeForStatus(status);
  const definition = getErrorDefinition(code);
  const rawAr = typeof body.messageAr === "string" && body.messageAr.trim() ? body.messageAr.trim() : "";
  const rawEn = typeof body.messageEn === "string" && body.messageEn.trim() ? body.messageEn.trim() : "";
  const legacy = typeof body.error === "string" && body.error.trim() ? body.error.trim() : "";
  const legacyMessage = typeof body.message === "string" && body.message.trim() ? body.message.trim() : "";

  // Routes that still return a hand-written `{ error, code }` body use codes
  // that are not in the catalogue. Those used to collapse into the generic
  // "unexpected error" text and hide the real reason (a customer with
  // contracts, a duplicate phone, a failed settlement check). When the code is
  // unknown, the route's own message is the reason, so show it.
  const known = isKnownError(code);
  const ownMessage = legacy || legacyMessage;
  // The route's own sentence wins over the catalogue line. A refusal that says
  // «لا يمكن حذف شركة مرتبطة ببيانات أخرى» hides the counts and the way
  // through that the route actually sent; the generic line is only a fallback
  // for a route that said nothing. English still prefers the catalogue text,
  // because the routes write Arabic.
  const messageAr = rawAr || ownMessage || definition.ar;
  const messageEn = rawEn || (known ? definition.en : ownMessage || definition.en) || "An error occurred.";

  return {
    code,
    messageAr,
    messageEn,
    hintAr: typeof body.hintAr === "string" ? body.hintAr : known || !ownMessage ? definition.hintAr : undefined,
    hintEn: typeof body.hintEn === "string" ? body.hintEn : known || !ownMessage ? definition.hintEn : undefined,
    requestId: typeof body.requestId === "string" ? body.requestId : undefined,
    path: typeof window === "undefined" ? undefined : window.location.pathname,
    action,
    at: new Date().toISOString(),
    source: "api",
  };
}

/** Browser fetch failures are network problems, not mysterious UI crashes. */
export function isNetworkFailure(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|aborted|abort|timeout|timed out|terminated/i.test(raw);
}

/** A fetch that never got a response — the real cause behind "Failed to fetch". */
export function networkErrorInfo(error: unknown, action = "network"): ClientErrorInfo {
  const definition = getErrorDefinition("NETWORK_ERROR");
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown network error";
  return {
    code: "NETWORK_ERROR",
    messageAr: definition.ar,
    messageEn: definition.en,
    hintAr: definition.hintAr,
    hintEn: definition.hintEn,
    path: typeof window === "undefined" ? undefined : window.location.pathname,
    action,
    at: new Date().toISOString(),
    source: "client",
    details: raw.slice(0, 800),
  };
}

/** JS exceptions / rejected promises outside an API response. */
export function clientExceptionInfo(error: unknown, action = "client"): ClientErrorInfo {
  if (isNetworkFailure(error)) return networkErrorInfo(error, action);
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown client error";
  return {
    code: "CLIENT_ERROR",
    messageAr: "حدث خطأ في الواجهة أثناء تنفيذ العملية. لم تكتمل العملية.",
    messageEn: "A client-side error interrupted the action. The action was not completed.",
    hintAr: "أعد المحاولة. لو استمر الخطأ أرسل البلاغ.",
    hintEn: "Retry. If it persists, send the report.",
    path: typeof window === "undefined" ? undefined : window.location.pathname,
    action,
    at: new Date().toISOString(),
    source: "client",
    details: raw.slice(0, 800),
  };
}

/** Fire-and-forget report to the server. Never blocks the user action. */
export function reportClientError(info: ClientErrorInfo): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  return fetch("/api/error-reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(info),
    keepalive: true,
  })
    .then((response) => response.ok)
    .catch(() => false);
}
