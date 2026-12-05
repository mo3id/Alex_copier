"use client";

import { Suspense, useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";

// Module-level handoff survives React's child-before-parent effect order:
// `<AddFormBoundary />` often runs its effect before the page's
// `useAutoAddForm` attaches the window listener and before `router.replace`
// strips `?add=1`.
let pendingAddPath: string | null = null;

function AddParamHandler() {
  const searchParams = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    if (searchParams.get("add") === "1") {
      const path = window.location.pathname;
      pendingAddPath = path;
      window.dispatchEvent(new CustomEvent("erp-open-add"));
      router.replace(path, { scroll: false });
    }
  }, [searchParams, router]);

  return null;
}

/**
 * Runs `onOpen` when the page is opened with `?add=1`.
 *
 * This takes the action as a callback rather than returning a boolean. Returning
 * a flag forced every screen into a second effect that copied it into the
 * modal's own state, which is an extra render pass on every page load. Calling
 * back from the event listener lets the screen open its form directly.
 *
 * The callback is held in a ref so that passing an inline arrow function does
 * not tear down and re-add the listener on every render.
 */
export function useAutoAddForm(onOpen: () => void) {
  const onOpenRef = useRef(onOpen);

  useEffect(() => {
    onOpenRef.current = onOpen;
  });

  useEffect(() => {
    const consumePending = () => {
      pendingAddPath = null;
      onOpenRef.current();
    };
    const handler = () => consumePending();
    window.addEventListener("erp-open-add", handler);

    const hasQuery = new URLSearchParams(window.location.search).get("add") === "1";
    if (hasQuery || pendingAddPath === window.location.pathname) {
      consumePending();
    }

    return () => window.removeEventListener("erp-open-add", handler);
  }, []);
}

export function AddFormBoundary() {
  return (
    <Suspense fallback={null}>
      <AddParamHandler />
    </Suspense>
  );
}
