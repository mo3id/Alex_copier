/**
 * The one thing the shell does when the session is gone.
 *
 * A 401 during boot used to leave the screen on the loading splash: the client
 * router was asked to move and nothing moved, so the user sat in front of a
 * spinner with no way out. A hard navigation always lands, and it carries the
 * page he was on so he comes back to it after signing in.
 */
let navigating = false;

export function signInAgain(reason: "expired" | "signed-out" = "expired") {
  if (typeof window === "undefined" || navigating) return;
  navigating = true;
  const here = `${window.location.pathname}${window.location.search}`;
  const next = here && !here.startsWith("/login") ? `&next=${encodeURIComponent(here)}` : "";
  const target = reason === "expired" ? `/login?expired=1${next}` : `/login?${next.replace(/^&/, "")}`;
  // replace, not assign: the expired page must not sit in the back history.
  window.location.replace(target);
}

/** True when a response says the caller is not signed in. */
export function isUnauthorized(response: { status?: number }): boolean {
  return response.status === 401;
}
