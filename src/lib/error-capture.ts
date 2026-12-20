import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The database layer cannot tell a failure the route will handle from one that
 * escapes it. This store lets that layer record what failed without deciding
 * anything: the API boundary reads it only when the request actually fails, so
 * a refusal a route handled leaves no report behind.
 */
export type CapturedDbFailure = {
  path: string;
  code: string;
  details: string;
};

type CaptureStore = { failures: CapturedDbFailure[] };

const storage = new AsyncLocalStorage<CaptureStore>();

export function runWithErrorCapture<T>(fn: () => T): T {
  return storage.run({ failures: [] }, fn);
}

export function captureDbFailure(failure: CapturedDbFailure): void {
  storage.getStore()?.failures.push(failure);
}

export function readCapturedDbFailures(): CapturedDbFailure[] {
  return storage.getStore()?.failures ?? [];
}
