"use client";

import Link from "next/link";
import { ArrowRight, FileQuestion } from "lucide-react";
import { useI18n } from "@/i18n/context";

/** The 404 inside the dashboard shell; its words come from the dictionary. */
export default function DashboardNotFound() {
  const { t, dir } = useI18n();
  return (
    <div
      dir={dir}
      className="flex min-h-[65vh] items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
          <FileQuestion size={28} />
        </div>
        <p className="text-xs font-semibold tracking-widest text-slate-400">404</p>
        <h1 className="mt-1 text-xl font-bold text-slate-900">{t("shell.notFoundTitle")}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          {t("shell.dashboardNotFoundBody")}
        </p>
        <div className="mt-6 flex justify-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
          >
            <ArrowRight size={16} />
            {t("shell.dashboardNotFoundBack")}
          </Link>
        </div>
      </div>
    </div>
  );
}
