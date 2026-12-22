"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { HelpCircle, X } from "lucide-react";
import { guides } from "@/lib/guides-content";
import { useI18n } from "@/i18n/context";

/**
 * The page's own explanation, opened where the person already is.
 *
 * The content is the guides page's own entry — one source of truth, so the
 * popup can never drift from the guide. The button sits fixed to the corner so
 * it never pushes a page's layout around, including on a narrow screen.
 */
const PAGE_GUIDES: Record<string, string> = {
  "/sales": "regular-sale",
  "/customers": "customer-payments",
  "/returns": "returns",
  "/purchases": "purchases",
  "/accounts": "chart-of-accounts",
  "/accounts/opening-balances": "opening-balances",
  "/audit-log": "audit-log",
  "/accounting/journal": "journal-entries",
  "/companies": "company-archive",
  "/inventory": "inventory",
  "/treasury": "treasury",
  "/suppliers": "suppliers",
  "/investors": "investors",
  "/hr/payroll": "payroll",
  "/reports": "reports",
  "/reports/contracts": "contract-margin-estimate",
  "/reports/engineers": "report-engineers",
  "/reports/cash": "cash-position-report",
  "/reports/inspection": "report-inspection",
  "/reports/warranties": "report-warranties",
  "/reports/satisfaction": "report-satisfaction",
  "/reports/investors": "report-investors",
  "/reports/negative-stock": "report-negative-stock",
  "/settings": "settings",
  "/machines": "machines",
  "/contracts": "contracts",
  "/service-requests": "service-requests",
  "/engineers": "engineers",
  "/hr/employees": "employees",
  "/hr/attendance": "attendance",
  "/hr/leaves": "leaves",
  "/expenses": "expenses",
  "/settlements": "settlements",
  "/users": "users",
  "/warehouses": "warehouses",
  "/products": "products",
  "/trade-ins": "trade-ins",
  "/workshop": "workshop",
  "/treasury/receipt": "treasury-receipt",
  "/error-reports": "error-reports",
  "/inventory/settings": "inventory-settings",
  "/workshop-daily": "workshop-daily",
  "/hr": "hr-dashboard",
  "/hr/departments": "hr-departments",
  "/treasury/payment": "treasury-payment",
  "/tests": "customer-tests",
  "/settings/roles": "roles",
  "/guides": "guides-page",
  "/": "dashboard",
};

export default function PageHelp() {
  const { t, locale, dir } = useI18n();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const guideId = pathname ? PAGE_GUIDES[pathname.replace(/\/$/, "") || "/"] : undefined;
  const item = guideId ? guides[locale].sections.find((section) => section.id === guideId) : undefined;

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!item) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("ui.pageGuide")}
        title={t("ui.pageGuide")}
        className="fixed bottom-5 left-5 z-40 flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-lg hover:bg-slate-50"
      >
        <HelpCircle size={18} className="text-slate-500" />
        <span className="hidden sm:inline">{t("ui.pageGuide")}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={item.title}
            onClick={(event) => event.stopPropagation()}
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
            dir={dir}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium text-slate-500">{item.category}</p>
                <h2 className="text-lg font-bold text-slate-800">{item.title}</h2>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label={t("ui.close")} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X size={20} />
              </button>
            </div>

            <p className="mb-4 text-sm leading-7 text-slate-700">{item.summary}</p>

            <h3 className="mb-1 text-sm font-semibold text-slate-800">{t("ui.whereItIsDone")}</h3>
            <ul className="mb-4 list-inside list-disc text-sm text-slate-700">
              {item.screens.map((screen) => <li key={screen}>{screen}</li>)}
            </ul>

            <h3 className="mb-1 text-sm font-semibold text-slate-800">{t("ui.howItIsDone")}</h3>
            <ol className="mb-4 list-inside list-decimal space-y-1 text-sm text-slate-700">
              {item.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>

            <h3 className="mb-1 text-sm font-semibold text-slate-800">{t("ui.whereItIsRecordedAnd")}</h3>
            <ul className="mb-4 list-inside list-disc space-y-1 text-sm text-slate-700">
              {item.effects.map((effect) => <li key={effect}>{effect}</li>)}
            </ul>

            {item.note && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <span className="font-semibold">{t("ui.importantNote")} </span>
                {item.note}
              </div>
            )}

            <p className="mt-4 text-xs text-slate-500">{t("ui.theSameExplanationIsAvailable")}</p>
          </div>
        </div>
      )}
    </>
  );
}
