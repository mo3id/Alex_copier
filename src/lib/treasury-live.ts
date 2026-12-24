/**
 * What the cash position is allowed to count.
 *
 * A reversed voucher is still a row: the reversal is a second voucher that
 * points back at the original. Counting both sides of that pair as movement
 * makes a screen read «12,348 in, 12,348 out» when no money stayed anywhere —
 * and it made a receipt that its invoice's delete had reversed look live. A
 * movement is live when it is neither a reversal nor the voucher a reversal
 * points at.
 *
 * A pair whose two halves fall in different windows is not a cancellation: the
 * original is in an earlier period and the money really did move back now, so
 * the reversal half counts in its own window and the original stays in its own.
 */

type Row = {
  id: string;
  direction: string;
  amount: number | string | null;
  reversedTransactionId: string | null;
};

export type LiveMovementSums = {
  in: number;
  out: number;
  count: number;
  /** Every row in the window, cancellations included. */
  grossIn: number;
  grossOut: number;
  grossCount: number;
  /** How much of each gross figure is a cancellation pair inside the window. */
  reversedIn: number;
  reversedOut: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export function splitLiveMovements(rows: Row[]): LiveMovementSums {
  const idsInWindow = new Set(rows.map((row) => row.id));
  const reversedInside = new Set(
    rows
      .filter((row) => row.reversedTransactionId && idsInWindow.has(row.reversedTransactionId))
      .map((row) => row.reversedTransactionId as string),
  );

  let liveIn = 0;
  let liveOut = 0;
  let liveCount = 0;
  let grossIn = 0;
  let grossOut = 0;
  let reversedIn = 0;
  let reversedOut = 0;

  for (const row of rows) {
    const amount = Number(row.amount) || 0;
    const isIn = row.direction === "IN";
    if (isIn) grossIn += amount;
    else grossOut += amount;

    // A reversal row cancels its original only when that original is in this
    // same window; otherwise the reversal is a movement of its own.
    const isReversalInside = Boolean(
      row.reversedTransactionId && idsInWindow.has(row.reversedTransactionId),
    );
    // An original whose reversal is in this window is the other half of the pair.
    const isReversedInside = reversedInside.has(row.id);

    if (isReversalInside || isReversedInside) {
      if (isIn) reversedIn += amount;
      else reversedOut += amount;
      continue;
    }
    if (isIn) liveIn += amount;
    else liveOut += amount;
    liveCount += 1;
  }

  return {
    in: round2(liveIn),
    out: round2(liveOut),
    count: liveCount,
    grossIn: round2(grossIn),
    grossOut: round2(grossOut),
    grossCount: rows.length,
    reversedIn: round2(reversedIn),
    reversedOut: round2(reversedOut),
  };
}

type MovementClient = {
  treasuryTransaction: {
    findMany: (args: unknown) => Promise<Row[]>;
  };
};

export async function liveMovementSums(
  client: MovementClient,
  where: Record<string, unknown>,
): Promise<LiveMovementSums> {
  const rows = await client.treasuryTransaction.findMany({
    where,
    select: { id: true, direction: true, amount: true, reversedTransactionId: true },
  });
  return splitLiveMovements(Array.isArray(rows) ? rows : []);
}
