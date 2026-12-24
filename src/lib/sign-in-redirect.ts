"use client";

import { decideUnauthorized } from "@/lib/session-redirect";

/**
 * The one way the app reacts to a 401: go to the sign-in screen, once.
 *
 * The decision itself lives in `session-redirect.ts` and is tested as a state
 * machine; this module only remembers when the last redirect happened (so a page
 * that answers 401 three times cannot reload the tab three times) and performs
 * the navigation.
 */
const LAST_REDIRECT_KEY = "instinct:last-signin-redirect";

function readLastRedirect(): number | null {
  try {
    const raw = sessionStorage.getItem(LAST_REDIRECT_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function rememberRedirect(at: number) {
  try {
    sessionStorage.setItem(LAST_REDIRECT_KEY, String(at));
  } catch {
    // Storage blocked: the cooldown is lost, the sign-in screen still wins.
  }
}

/**
 * Sends the reader to sign in, unless this tab just did that.
 * Returns true when a navigation was started.
 */
export function goToSignIn(): boolean {
  if (typeof window === "undefined") return false;
  const now = Date.now();
  const currentPath = `${window.location.pathname}${window.location.search}`;
  const action = decideUnauthorized({ currentPath, lastRedirectAt: readLastRedirect(), now });
  if (action.kind === "stay") return false;
  rememberRedirect(now);
  window.location.replace(action.to);
  return true;
}
