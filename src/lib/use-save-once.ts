"use client";

import { useRef } from "react";

/**
 * قفل الحفظ: دوسة واحدة، طلب واحد.
 *
 * `saving` in state is not a lock. Three clicks in the same frame all read the
 * old value — React has not re-rendered yet — so all three go out, and a payment
 * of 100 became three payments of 100 with one toast. This holds the flag in a
 * ref, which changes the instant it is set.
 */
export function useSaveOnce() {
  const inFlight = useRef(false);
  return {
    /** Take the lock. False means a save is already on its way. */
    begin(): boolean {
      if (inFlight.current) return false;
      inFlight.current = true;
      return true;
    },
    /** Release it, whatever the outcome. */
    end() {
      inFlight.current = false;
    },
    get busy() {
      return inFlight.current;
    },
  };
}
