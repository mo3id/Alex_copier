/**
 * Where the app goes when a request says the caller is not signed in.
 *
 * This is the whole of it, kept as a pure decision so it can be walked through
 * every state in a test instead of being discovered in a browser. The rules it
 * has to satisfy, in order:
 *
 *  - signing in again must be reachable: a 401 always ends at the sign-in form;
 *  - no loop: a 401 that arrives while already on the sign-in screen changes
 *    nothing, and a redirect that just happened is not repeated;
 *  - one hop: the decision never names another protected page, so it cannot
 *    produce a chain;
 *  - the page the reader was on travels with him, and only as a path on this
 *    site.
 */
export type UnauthorizedAction =
  | { kind: "stay" }
  | { kind: "redirect"; to: string };

export interface UnauthorizedState {
  /** Path the reader is on now, with its query string. */
  currentPath: string;
  /** When this tab last redirected because of a 401, or null. */
  lastRedirectAt: number | null;
  /** Now. */
  now: number;
  /** How long after a redirect the tab refuses to redirect again. */
  cooldownMs?: number;
}

export const DEFAULT_COOLDOWN_MS = 10_000;

/** True for a path on this site. `//host` and `http…` are not paths. */
export function isSafeNext(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\");
}

/** The sign-in URL for a reader who was on `currentPath`. */
export function signInUrl(currentPath: string): string {
  const path = isSafeNext(currentPath) ? currentPath : "/";
  const isLogin = path === "/login" || path.startsWith("/login?");
  return isLogin ? "/login?expired=1" : `/login?expired=1&next=${encodeURIComponent(path)}`;
}

export function decideUnauthorized(state: UnauthorizedState): UnauthorizedAction {
  const cooldown = state.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  // Already signing in: a second 401 here is the form's own answer, not a reason
  // to navigate anywhere. This is the edge that used to close the loop.
  if (state.currentPath === "/login" || state.currentPath.startsWith("/login?")) return { kind: "stay" };
  // One redirect per cooldown window: a page that answers 401 three times in a
  // row must not reload the tab three times.
  if (state.lastRedirectAt !== null && state.now - state.lastRedirectAt < cooldown) return { kind: "stay" };
  return { kind: "redirect", to: signInUrl(state.currentPath) };
}
