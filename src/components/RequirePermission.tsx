"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useSessionUser } from "@/components/SessionUserProvider";
import { usePermissions } from "@/components/PermissionsProvider";
import PrinterLoader from "@/components/PrinterLoader";
import type { Page } from "@/lib/permissions";
import { signInAgain } from "@/lib/boot-guard";
import { useI18n } from "@/i18n/context";

/**
 * Client-side page gate.
 *
 * This is a usability measure, not the security boundary: it stops a user who
 * lost access from staring at a broken page or a dead sidebar. The real control
 * is the server guard on the matching API route, which refuses the data with a
 * 403 even if this component is bypassed.
 *
 * Holding any one of `pages` is enough, mirroring requireAnyPage.
 */
export default function RequirePermission({
  pages,
  children,
  redirect = true,
}: {
  pages: Page | Page[];
  children: ReactNode;
  redirect?: boolean;
}) {
  const { can, ready } = usePermissions();
  const { t } = useI18n();
  const sessionUser = useSessionUser();
  const status = sessionUser.ready ? "authenticated" : "loading";
  const router = useRouter();
  const list = Array.isArray(pages) ? pages : [pages];
  const allowed = list.some((page) => can(page));

  // A boot that never answers is a failure the reader can act on, not a splash
  // to stare at for ever.
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (ready && status !== "loading") {
      setStuck(false);
      return;
    }
    const timer = setTimeout(() => setStuck(true), 10_000);
    return () => clearTimeout(timer);
  }, [ready, status]);

  useEffect(() => {
    if (ready && status === "authenticated" && !allowed && redirect) {
      router.replace("/unauthorized");
    }
  }, [ready, status, allowed, redirect, router]);

  // Hold the page back until the answer is known, otherwise a forbidden page
  // flashes its contents for a frame before the redirect. Ten seconds is not a
  // loading state any more: it says so and offers the two ways out.
  if (!ready || status === "loading") {
    if (stuck) {
      return (
        <div dir="rtl" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-medium text-amber-700">{t("shell.permissionsTimedOut")}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {t("common.retry")}
            </button>
            <button
              type="button"
              onClick={() => signInAgain()}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t("shell.signInAgain")}
            </button>
          </div>
        </div>
      );
    }
    // No label prop: an empty string stopped the loader's own default text, so
    // the splash had no word on it at all.
    return <PrinterLoader fullScreen />;
  }

  if (!allowed) {
    return redirect ? null : <>{children}</>;
  }

  return <>{children}</>;
}
