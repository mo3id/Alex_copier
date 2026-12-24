import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Whether the code running right now is a preview.
 *
 * A preview is a real save whose transaction is rolled back, so anything it
 * wrote to the database disappears with it. Anything it did *outside* the
 * database would not: a notification delivered, a file written, a message sent.
 * Those helpers check this flag and do nothing while it is set, so a preview
 * cannot reach a person or a disk before someone has confirmed the save.
 */
const storage = new AsyncLocalStorage<{ preview: true }>();

export function runInPreview<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run({ preview: true }, fn);
}

export function isPreviewMode(): boolean {
  return storage.getStore()?.preview === true;
}
