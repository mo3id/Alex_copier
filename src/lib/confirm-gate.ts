/**
 * The confirmation gate.
 *
 * A confirmation is a promise that a submit handler awaits before it sends
 * anything. If that promise never settles, the handler never resumes: the
 * button looks dead, no request leaves the page and nothing tells the user
 * why. That is exactly how a 0% investor could not be saved.
 *
 * So the "always settles" rule lives here, once, instead of in every caller:
 *
 *   - `answer(value)` settles the open request exactly once.
 *   - `ask()` supersedes an open request by answering it `false`, so the
 *     caller waiting on the older one can never be orphaned.
 *   - `abandon()` settles everything `false`; the provider calls it when it
 *     unmounts, so a dialog torn down mid-question still frees its caller.
 *
 * A request therefore always settles exactly once, whichever way the dialog
 * ends: confirm, cancel, escape, backdrop click, a newer question, or the
 * dialog going away.
 */

export type ConfirmOutcome = boolean;

export interface ConfirmGate<T, R = ConfirmOutcome> {
  /** Open a question. Any earlier unanswered question is answered with the abandoned value. */
  ask(options: T): Promise<R>;
  /** Answer the open question. A second answer, or none, is a no-op. */
  answer(value: R): void;
  /** Answer every open question with the abandoned value (used when the dialog unmounts). */
  abandon(): void;
  /** The open question's options, or null when nothing is being asked. */
  current(): T | null;
  /** How many questions are still waiting for an answer. */
  pendingCount(): number;
  subscribe(listener: () => void): () => void;
}

interface PendingRequest<T, R> {
  id: number;
  options: T;
  resolve: (value: R) => void;
}

/**
 * `abandoned` is what a question settles to when nobody answers it: `false` for
 * a yes/no question, an empty reason for one that asks for text as well.
 */
export function createConfirmGate<T, R = ConfirmOutcome>(abandoned: R = false as unknown as R): ConfirmGate<T, R> {
  let sequence = 0;
  let pending: PendingRequest<T, R> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((listener) => listener());
  };

  // Resolve outside the `pending` bookkeeping so a resolve callback that asks
  // again (a handler that re-opens a confirmation) cannot corrupt this one.
  const settle = (request: PendingRequest<T, R> | null, value: R) => {
    if (!request) return;
    if (pending && pending.id === request.id) pending = null;
    request.resolve(value);
  };

  return {
    ask(options) {
      settle(pending, abandoned);
      return new Promise<R>((resolve) => {
        pending = { id: ++sequence, options, resolve };
        emit();
      });
    },
    answer(value) {
      settle(pending, value);
      emit();
    },
    abandon() {
      settle(pending, abandoned);
      emit();
    },
    current() {
      return pending ? pending.options : null;
    },
    pendingCount() {
      return pending ? 1 : 0;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
