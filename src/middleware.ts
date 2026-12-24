import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isBlockedForRole } from "@/lib/route-access";

export async function middleware(request: NextRequest) {
  const secureCookie = request.nextUrl.protocol === "https:";
  const token = await getToken({
    req: request,
    secret: process.env.AUTH_SECRET,
    secureCookie,
  });
  const { pathname } = request.nextUrl;

  // الصفحات العامة
  const publicPaths = ["/login", "/api/auth"];
  const isPublic = publicPaths.some((p) => pathname.startsWith(p));

  if (isPublic) {
    // The sign-in page is never redirected away from, whatever the cookie says.
    // Bouncing a signed-in-looking visitor from /login to / was the second half
    // of a redirect loop: a cookie the APIs reject (a user that no longer
    // resolves, a stale session) still read as signed in here, so the shell sent
    // him to /login and this sent him straight back to the dashboard.
    return NextResponse.next();
  }

  // لو مش مسجل دخول، رجعه لصفحة تسجيل الدخول
  // ملاحظة: /api/* مستثنى من الـ matcher أدناه، فالـ middleware لا يحمي المسارات
  // إطلاقًا. كل API route يحمي نفسه بـ requireAuth/requirePageAccess/requireAction،
  // ويتحقق من ذلك في tests/api/route-auth-matrix.test.ts لكل method في كل route.
  if (!token) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  // T42: owner-mandated hard block, enforced before any page renders.
  if (isBlockedForRole((token as { role?: string }).role, pathname)) {
    return NextResponse.redirect(new URL("/unauthorized", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
