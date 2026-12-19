"use client";

import Link from "next/link";
import { useI18n } from "@/i18n/context";

/**
 * The root 404. It is a client component only because its words come from the
 * same dictionary as every screen: the strings are not copied here, so the two
 * languages cannot drift apart.
 */
export default function NotFoundPage() {
  const { t, dir } = useI18n();
  return (
    <div dir={dir} className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-5xl font-extrabold text-sky-600">404</p>
        <h1 className="mt-3 text-xl font-bold text-slate-900">{t("shell.notFoundTitle")}</h1>
        <p className="mt-2 text-sm text-slate-600">
          {t("shell.notFoundBody")}
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-700"
        >
          {t("shell.notFoundBack")}
        </Link>
      </div>
    </div>
  );
}
