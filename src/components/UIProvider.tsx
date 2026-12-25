"use client";

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  useSyncExternalStore, type ReactNode,
} from "react";
import { CheckCircle2, XCircle, Info, X, AlertTriangle, ClipboardCopy, Send, ChevronLeft } from "lucide-react";
import { useI18n } from "@/i18n/context";
import {
  clientExceptionInfo,
  getErrorLocale,
  reportClientError,
  subscribeError,
  type ClientErrorInfo,
} from "@/lib/client-errors";
import { formatErrorDetails } from "@/lib/api-client";
import { createConfirmGate, type ConfirmGate } from "@/lib/confirm-gate";

type ToastKind = "success" | "error" | "info";

type ConfirmRequest =
  | { kind: "confirm"; options: ConfirmOptions }
  | { kind: "reason"; options: ReasonConfirmOptions };

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  errorInfo?: ClientErrorInfo;
}

interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /**
   * A click outside the card cancels by default. Money questions turn it off:
   * the card opens under the cursor that just pressed «ترحيل», so an impatient
   * second click landed on the backdrop and threw the question away before the
   * accountant could read it. Only «إلغاء» and Escape close those.
   */
  dismissOnBackdrop?: boolean;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string, info?: ClientErrorInfo) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi>({
  success: () => {},
  error: () => {},
  info: () => {},
});

export interface ReasonConfirmOptions extends ConfirmOptions {
  /** Label above the required reason field. */
  reasonLabel?: string;
  reasonPlaceholder?: string;
}

export interface ReasonConfirmResult {
  confirmed: boolean;
  reason: string;
}

const ConfirmContext = createContext<(options: ConfirmOptions) => Promise<boolean>>(
  async () => false,
);

const ReasonConfirmContext = createContext<(options: ReasonConfirmOptions) => Promise<ReasonConfirmResult>>(
  async () => ({ confirmed: false, reason: "" }),
);

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function useConfirm() {
  return useContext(ConfirmContext);
}

/** A confirmation that also collects a written reason before it can be accepted. */
export function useReasonConfirm() {
  return useContext(ReasonConfirmContext);
}

const TOAST_STYLES: Record<ToastKind, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border-red-200 bg-red-50 text-red-700",
  info: "border-blue-200 bg-blue-50 text-blue-800",
};

function localizedMessage(info: ClientErrorInfo): string {
  return getErrorLocale() === "ar" ? info.messageAr : info.messageEn;
}

function ToastIcon({ kind }: { kind: ToastKind }) {
  if (kind === "success") return <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />;
  if (kind === "error") return <XCircle size={18} className="shrink-0 text-red-600" />;
  return <Info size={18} className="shrink-0 text-blue-600" />;
}

function ErrorDetailsDialog({
  info, onClose,
}: { info: ClientErrorInfo; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatErrorDetails(info, locale));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const send = async () => {
    setSendState("sending");
    const ok = await reportClientError(info);
    setSendState(ok ? "sent" : "failed");
  };

  const field = (label: string, value?: string, dir?: "rtl" | "ltr") =>
    value ? (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="block text-[11px] font-medium text-slate-500">{label}</span>
        <span dir={dir} className="mt-0.5 block break-words font-mono text-xs text-slate-800">{value}</span>
      </div>
    ) : null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("common.errorDetails")}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-red-100 bg-red-50 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-red-600">
              <AlertTriangle size={20} />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">{t("common.errorDetails")}</h2>
              <p className="mt-0.5 text-xs text-red-700">{t("common.errorDetailsIntro")}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1.5 text-slate-500 hover:bg-white">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div>
            <span className="mb-1 block text-xs font-semibold text-slate-500">{t("common.arabicMessage")}</span>
            <p dir="rtl" className="rounded-xl border border-red-200 bg-red-50/60 p-3 text-sm font-medium leading-7 text-red-900">
              {info.messageAr}
            </p>
            {info.hintAr && (
              <p dir="rtl" className="mt-2 rounded-lg bg-amber-50 p-2.5 text-xs leading-6 text-amber-800">
                💡 {info.hintAr}
              </p>
            )}
          </div>

          {/* In the Arabic UI the English copy is the same sentence again; it
              only adds noise, so it is shown to English readers only. */}
          {locale !== "ar" && (
            <div>
              <span className="mb-1 block text-xs font-semibold text-slate-500">{t("common.englishMessage")}</span>
              <p dir="ltr" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-start text-sm leading-6 text-slate-700">
                {info.messageEn}
              </p>
              {info.hintEn && <p dir="ltr" className="mt-2 text-start text-xs text-slate-500">{info.hintEn}</p>}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {field(t("common.errorCode"), info.code, "ltr")}
            {field(t("common.requestId"), info.requestId, "ltr")}
            {field(t("common.page"), info.path, "ltr")}
            {field(t("common.time"), info.at, "ltr")}
            {field(t("common.action"), info.action)}
          </div>

          {info.details && (
            <div>
              <span className="mb-1 block text-xs font-semibold text-slate-500">{t("common.technicalDetails")}</span>
              <pre dir="ltr" className="max-h-40 overflow-auto rounded-lg bg-slate-900 p-3 text-start text-[11px] leading-5 text-slate-200">
                {info.details}
              </pre>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button type="button" onClick={onClose} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <ChevronLeft size={15} /> {t("common.close")}
          </button>
          <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <ClipboardCopy size={15} /> {copied ? t("common.copied") : t("common.copyDetails")}
          </button>
          <button
            type="button"
            onClick={send}
            disabled={sendState === "sending" || sendState === "sent"}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Send size={15} />
            {sendState === "sending"
              ? t("common.sendingReport")
              : sendState === "sent"
                ? t("common.reportSent")
                : t("common.sendReport")}
          </button>
          {sendState === "failed" && <span className="text-xs text-red-600">{t("common.reportFailed")}</span>}
        </div>
      </div>
    </div>
  );
}

export default function UIProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [detailInfo, setDetailInfo] = useState<ClientErrorInfo | null>(null);
  const nextId = useRef(0);
  const latestErrorRef = useRef<ClientErrorInfo | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const previousConfirmFocusRef = useRef<HTMLElement | null>(null);
  // One gate owns every confirmation in the app. It guarantees each request
  // settles exactly once (see lib/confirm-gate), so a submit handler awaiting
  // a confirmation can never be left waiting forever.
  const [gate] = useState(() => createConfirmGate<ConfirmRequest, ReasonConfirmResult>({ confirmed: false, reason: "" }));
  const [reasonDraft, setReasonDraft] = useState("");
  const confirmState = useSyncExternalStore(gate.subscribe, gate.current, () => null);
  const confirmWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearConfirmWatchdog = useCallback(() => {
    if (confirmWatchdogRef.current) {
      clearTimeout(confirmWatchdogRef.current);
      confirmWatchdogRef.current = null;
    }
  }, []);

  // The dialog is on screen: the question is answerable, so the watchdog's job
  // is done.
  useEffect(() => {
    if (confirmState) clearConfirmWatchdog();
  }, [confirmState, clearConfirmWatchdog]);

  useEffect(() => {
    if (!confirmState) return;
    previousConfirmFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      confirmCancelRef.current?.focus();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        gate.answer({ confirmed: false, reason: "" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      previousConfirmFocusRef.current?.focus();
      previousConfirmFocusRef.current = null;
    };
  }, [confirmState, gate]);

  const lastToastRef = useRef<{ kind: ToastKind; text: string; at: number }>({ kind: "info", text: "", at: 0 });
  const push = useCallback((kind: ToastKind, message: string, info?: ClientErrorInfo) => {
    // The same refusal can arrive twice: the screen toasts what the server said,
    // and the error bus reports the same response. Two identical cards read as
    // two different problems, so a repeat of what is already on screen is not
    // shown again.
    const text = message.trim();
    if (text && lastToastRef.current.kind === kind && lastToastRef.current.text === text && Date.now() - lastToastRef.current.at < 2500) {
      return;
    }
    lastToastRef.current = { kind, text, at: Date.now() };
    const id = ++nextId.current;
    const errorInfo = kind === "error" ? info ?? latestErrorRef.current ?? undefined : undefined;
    latestErrorRef.current = null;
    setToasts((prev) => [...prev, { id, kind, message, errorInfo }]);
    // A refusal is read, not glanced at: an error stays twice as long as a
    // confirmation, so a rejection the accountant has to act on is still on
    // screen when he looks back at it (ت7).
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, kind === "error" ? 12000 : 6000);
  }, []);

  // One subscription handles both API errors (formatted in api-client) and raw
  // JS exceptions, so no action can fail silently.
  useEffect(() => {
    const unsubscribe = subscribeError((info) => {
      latestErrorRef.current = info;
      if (info.source === "client") push("error", localizedMessage(info), info);
    });
    const onError = (event: ErrorEvent) => {
      const info = clientExceptionInfo(event.error, "window.onerror");
      push("error", localizedMessage(info), info);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const info = clientExceptionInfo(event.reason, "unhandledrejection");
      push("error", localizedMessage(info), info);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      unsubscribe();
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [push]);

  // Memoized so consumers (`useToast`, hooks keying off `toastError`) get a
  // referentially stable API. Otherwise a fresh `toastApi` every render would
  // recreate callbacks (e.g. `useCallback(..., [toastError])`) and re-fire
  // effects → refetch loops / flickering data on company-tab filters.
  const toastApi: ToastApi = useMemo(
    () => ({
      success: (message: string) => push("success", message),
      error: (message: string, info?: ClientErrorInfo) => push("error", message, info),
      info: (message: string) => push("info", message),
    }),
    [push],
  );

  const openQuestion = useCallback(
    (request: ConfirmRequest) => {
      const answer = gate.ask(request);
      // Last line of defence: if the question somehow never reaches the screen
      // (a render error, a portal that never mounts), answer it ourselves and
      // say so, instead of leaving the caller's button dead.
      clearConfirmWatchdog();
      confirmWatchdogRef.current = setTimeout(() => {
        confirmWatchdogRef.current = null;
        if (gate.pendingCount() > 0 && !confirmCancelRef.current) {
          gate.abandon();
          push("error", t("common.confirmUnavailable"));
        }
      }, 4000);
      return answer;
    },
    [gate, clearConfirmWatchdog, push, t],
  );

  const confirm = useCallback(
    async (options: ConfirmOptions) => {
      const result = await openQuestion({ kind: "confirm", options });
      return result.confirmed;
    },
    [openQuestion],
  );

  const confirmWithReason = useCallback(
    (options: ReasonConfirmOptions) => {
      setReasonDraft("");
      return openQuestion({ kind: "reason", options });
    },
    [openQuestion],
  );

  const settle = useCallback((value: boolean) => {
    clearConfirmWatchdog();
    gate.answer({ confirmed: value, reason: "" });
  }, [gate, clearConfirmWatchdog]);

  const settleReason = useCallback((confirmed: boolean) => {
    clearConfirmWatchdog();
    gate.answer({ confirmed, reason: confirmed ? reasonDraft.trim() : "" });
  }, [gate, clearConfirmWatchdog, reasonDraft]);

  // The dialog unmounts with the provider (route change, sign-out, a crash in
  // the tree): free every caller still waiting rather than stranding it.
  useEffect(() => () => {
    clearConfirmWatchdog();
    gate.abandon();
  }, [gate, clearConfirmWatchdog]);

  return (
    <ToastContext.Provider value={toastApi}>
      <ConfirmContext.Provider value={confirm}>
        <ReasonConfirmContext.Provider value={confirmWithReason}>
        {children}

        <div className="pointer-events-none fixed bottom-4 start-4 z-[80] flex w-full max-w-sm flex-col gap-2 px-4">
          {toasts.map((item) => (
            <div
              key={item.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-2 rounded-xl border px-4 py-3 text-sm shadow-lg ${TOAST_STYLES[item.kind]}`}
            >
              <ToastIcon kind={item.kind} />
              <span className="flex-1 leading-6">{item.message}</span>
              {item.errorInfo && (
                <button
                  type="button"
                  onClick={() => setDetailInfo(item.errorInfo!)}
                  className="shrink-0 rounded-md bg-white/70 px-2 py-1 text-[11px] font-bold text-inherit underline decoration-dotted hover:bg-white"
                >
                  {t("common.details")}
                </button>
              )}
              <button
                onClick={() => setToasts((prev) => prev.filter((toastItem) => toastItem.id !== item.id))}
                aria-label={t("common.close")}
                className="shrink-0 text-inherit opacity-60 hover:opacity-100"
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>

        {detailInfo && <ErrorDetailsDialog info={detailInfo} onClose={() => setDetailInfo(null)} />}

        {confirmState && (() => {
          const asksReason = confirmState.kind === "reason";
          const options = confirmState.kind === "reason" ? confirmState.options : confirmState.options;
          return (
            <div
              className="pointer-events-auto fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[1px]"
              onClick={() => {
                if (options.dismissOnBackdrop !== false) settle(false);
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="confirm-dialog-title"
                // The width is stated outright: a card that stretches to the
                // page width is a bar across the form, and that is how the
                // payroll warning was drawn while every other question was a
                // card.
                className="w-[min(480px,calc(100vw-1.5rem))] max-w-[480px] cursor-default overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="bg-gradient-to-r from-red-50 to-rose-50 px-4 pb-4 pt-5 sm:px-6">
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                      <AlertTriangle size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 id="confirm-dialog-title" className="text-lg font-semibold text-slate-900">
                        {options.title || t("common.confirmTitle")}
                      </h2>
                      <p className="mt-2 text-sm leading-6 whitespace-pre-line text-slate-600">{options.message}</p>
                    </div>
                  </div>
                </div>

                {asksReason && (
                  <div className="px-4 pt-4 sm:px-6">
                    <label htmlFor="confirm-reason" className="mb-1 block text-sm font-medium text-slate-700">
                      {confirmState.kind === "reason" ? confirmState.options.reasonLabel || t("common.reasonLabel") : t("common.reasonLabel")}
                    </label>
                    <textarea
                      id="confirm-reason"
                      value={reasonDraft}
                      onChange={(e) => setReasonDraft(e.target.value)}
                      placeholder={confirmState.kind === "reason" ? confirmState.options.reasonPlaceholder : undefined}
                      rows={3}
                      autoFocus
                      aria-invalid={!reasonDraft.trim()}
                      aria-describedby={!reasonDraft.trim() ? "confirm-reason-hint" : undefined}
                      className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400/40 ${
                        reasonDraft.trim() ? "border-slate-300" : "border-rose-300 bg-rose-50/40"
                      }`}
                    />
                    {/* The confirm stays disabled without a reason, so the dialog
                        says why. A disabled button alone read as a broken screen. */}
                    {!reasonDraft.trim() && (
                      <p id="confirm-reason-hint" className="mt-1 text-xs font-medium text-rose-600">
                        {t("ui.writeTheReasonHereThe")}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-col-reverse gap-2 px-4 py-4 sm:flex-row sm:justify-end sm:px-6">
                  <button
                    ref={confirmCancelRef}
                    type="button"
                    onClick={() => settle(false)}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400/40"
                  >
                    <X size={15} />
                    {options.cancelLabel || (options.confirmLabel?.includes(t("ui.cancel")) ? t("ui.back") : t("common.cancel"))}
                  </button>
                  {asksReason && !reasonDraft.trim() && (
                    <span className="me-auto self-center text-xs font-medium text-rose-600">
                      {t("ui.theReasonIsRequiredBefore")}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => (asksReason ? settleReason(true) : settle(true))}
                    disabled={asksReason && !reasonDraft.trim()}
                    aria-describedby={asksReason && !reasonDraft.trim() ? "confirm-reason-hint" : undefined}
                    className="inline-flex items-center justify-center rounded-xl bg-red-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                  >
                    {options.confirmLabel || t("common.confirm")}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
        </ReasonConfirmContext.Provider>
      </ConfirmContext.Provider>
    </ToastContext.Provider>
  );
}
