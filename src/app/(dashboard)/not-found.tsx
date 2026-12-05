import Link from "next/link";

/**
 * Arabic 404 for every page inside the dashboard shell. Without this file the
 * dashboard fell back to the root not-found, which renders outside the shell
 * and in English.
 */
export default function DashboardNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6" dir="rtl">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <p className="text-4xl font-bold text-slate-900">404</p>
        <h1 className="mt-3 text-xl font-bold text-slate-900">الصفحة غير موجودة</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          الرابط اللي فتحته مش موجود أو تم نقله. تقدر ترجع للرئيسية وتكمل شغلك من هناك.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700"
        >
          الرجوع للرئيسية
        </Link>
      </div>
    </div>
  );
}
