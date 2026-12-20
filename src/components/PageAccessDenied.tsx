"use client";

import { useI18n } from "@/i18n/context";

/**
 * One refusal, the same words and the same shape on every guarded screen.
 *
 * A page a role cannot use must say so. An empty table reads as missing data,
 * and the person then asks why the numbers disappeared instead of why they do
 * not have access.
 */
export default function PageAccessDenied({ page }: { page: string }) {
  const { t } = useI18n();
  return (
    <div className="p-6" dir="rtl">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
        <p className="text-lg font-bold text-amber-800">{t("ui.accessNotAllowed")}</p>
        <p className="mt-2 text-sm text-amber-700">
          {t("ui.youDoNotHaveAccessP1", { p1: page })}
        </p>
      </div>
    </div>
  );
}
