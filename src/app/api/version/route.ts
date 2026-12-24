import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";

/**
 * Which build is serving right now.
 *
 * The shell compares this with the build it loaded. A browser holding an old
 * shell — the classic "stuck on the loading screen after a deploy" — sees a
 * different id and reloads itself, so the user never has to clear a cache.
 */
export async function GET() {
  // Signed-in only, like every other route: the build id is not a secret, but a
  // public endpoint is one more door, and this one only ever runs in the app.
  const user = await requireAuth();
  if (!user) {
    return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول.", code: "UNAUTHORIZED" }, { status: 401 });
  }
  const build =
    (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA ?? "").trim() ||
    process.env.NEXT_PUBLIC_BUILD_TIME ||
    "dev";
  return NextResponse.json(
    { build },
    { headers: { "Cache-Control": "no-store, must-revalidate" } },
  );
}
