import Link from "next/link";

export default function NotFoundPage() {
  return (
    <div dir="rtl" className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-5xl font-extrabold text-sky-600">404</p>
        <h1 className="mt-3 text-xl font-bold text-slate-900">الصفحة غير موجودة</h1>
        <p className="mt-2 text-sm text-slate-600">
          الرابط الذي حاولت فتحه غير متاح أو تم نقله.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-700"
        >
          العودة للرئيسية
        </Link>
      </div>
    </div>
  );
}
