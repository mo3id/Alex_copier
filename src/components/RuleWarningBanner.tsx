"use client";

import { AlertTriangle } from "lucide-react";
import { useI18n } from "@/i18n/context";

interface RuleWarningBannerProps {
  messages: string[];
  busy?: boolean;
  onContinue: () => void;
  onDismiss: () => void;
}

/**
 * Yellow, non-blocking warning shown inside a popup when a business rule was
 * broken. The user can go back and edit, or continue anyway (the action then
 * completes and the override is noted on the record).
 */
export default function RuleWarningBanner({ messages, busy, onContinue, onDismiss }: RuleWarningBannerProps) {
  const { t } = useI18n();
  if (!messages.length) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 shadow-sm"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{t("ui.warningABusinessRuleIs")}</p>
          <ul className="mt-1.5 list-disc space-y-1 pr-5 text-xs leading-relaxed">
            {messages.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-800">
            {t("ui.youCanEditTheData")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onContinue}
              className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-600 disabled:opacity-60"
            >
              {busy ? t("ui.saving_2") : t("ui.continueAnyway")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onDismiss}
              className="rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-60"
            >
              {t("ui.editTheData")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
