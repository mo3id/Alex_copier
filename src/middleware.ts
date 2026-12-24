import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isBlockedForRole } from "@/lib/route-access";

/**
 * The cookie names next-auth can use for this app, secure and not.
 *
 * Kept here so a token the server will not accept can be cleared instead of
 * being carried around the site.
 */
const SESSION_COOKIE_NAMES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];

/**
 * The routes that must stay reachable with no session: the sign-in form, the
 * auth endpoints, and the password-reset pages. Nothing about a cookie may take
 * the reader away from them.
 */
const PUBLIC_PREFIXES = ["/login", "/api/auth", "/auth", "/reset", "/forgot"];

export async function middleware(request: NextRequest) {
  const secureCookie = request.nextUrl.protocol === "https:";
  const token = await getToken({
    req: request,
    secret: process.env.AUTH_SECRET,
    secureCookie,
  });
  const { pathname } = request.nextUrl;

  const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (isPublic) {
    // A public route is never redirected away from, whatever the cookie says.
    // Bouncing a signed-in-looking visitor from /login back to / was half of a
    // redirect loop: a cookie the APIs reject still read as signed in here, so
    // the shell sent the reader to /login and this sent him straight back.
    const response = NextResponse.next();
    if (!token) {
      // A token the server will not accept is exactly what made that stale
      // cookie look signed in. Clearing it here stops it coming back on the next
      // request, and the sign-in form is reached on the first try.
      for (const name of SESSION_COOKIE_NAMES) {
        if (request.cookies.has(name)) response.cookies.delete(name);
      }
    }
    return response;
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
