"use client";

import { useEffect } from "react";

/**
 * The last boundary: a failure outside the dashboard (a print page, a shared
 * statement link) gets a sentence and a way out instead of a blank screen.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app] page error:", error);
  }, [error]);

  return (
    <div dir="rtl" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-3xl text-red-600">!</div>
      <h2 className="text-lg font-bold text-slate-800">تعذّر فتح الصفحة</h2>
      <p className="max-w-md text-sm leading-7 text-slate-600">
        حصل خطأ غير متوقع في هذه الصفحة. جرّب تاني، ولو اتكرر ابلغنا بالصفحة اللي كنت فيها.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          إعادة المحاولة
        </button>
        <a
          href="/"
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          الصفحة الرئيسية
        </a>
      </div>
    </div>
  );
}
