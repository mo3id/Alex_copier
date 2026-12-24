import { prisma } from "@/lib/prisma";
import { runInPreview } from "@/lib/preview-context";

/** Thrown to roll the preview's transaction back; it never leaves this module. */
class PreviewRollback extends Error {}

/**
 * Run a save for real, then throw it away.
 *
 * A preview has to show the same numbers the save will write, and the only way
 * to be sure of that is to run the save itself. This runs the caller's function
 * inside one transaction, keeps whatever it returned, and then rolls the whole
 * thing back — so the preview reads the service's own result (balances, journal
 * lines, created rows) while the database keeps nothing.
 *
 * A refusal the save would hit (a locked period, an overdraft) is not swallowed:
 * it comes back as the error the screen shows, because that refusal is the most
 * useful thing a preview can tell someone.
 */
/** A preview may not hold a user waiting: it gives up and says so instead. */
export const PREVIEW_TIMEOUT_MS = 15_000;

export async function previewInRollback<T>(
  run: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
  options: { timeout?: number; maxWait?: number } = {},
): Promise<T> {
  let captured: T | undefined;
  let refusal: unknown;
  let ran = false;

  try {
    await runInPreview(() =>
      prisma.$transaction(
      async (tx) => {
        try {
          captured = await run(tx);
          ran = true;
        } catch (error) {
          refusal = error;
        }
        throw new PreviewRollback();
      },
        { timeout: options.timeout ?? PREVIEW_TIMEOUT_MS, maxWait: options.maxWait ?? 10_000 },
      ),
    );
  } catch (error) {
    if (!(error instanceof PreviewRollback)) throw error;
  }

  if (refusal) throw refusal;
  if (!ran) throw new Error("PREVIEW_DID_NOT_RUN");
  return captured as T;
}
