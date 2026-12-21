/**
 * What one counter reading comes to.
 *
 * The accountant types the price of a copy; the copies are the distance the
 * counter moved since the reading before it. A restart is a new counter, so the
 * copies are measured from zero — and a counter that somehow went backwards
 * bills nothing rather than a negative amount.
 */
export function meterReadingAmount(input: {
  reading: number;
  previousReading: number | null;
  unitPrice: number | null;
  isRestart?: boolean;
}): { copies: number; amount: number | null } {
  const { reading, previousReading, unitPrice, isRestart } = input;
  const copies =
    previousReading != null && !isRestart ? Math.max(0, reading - previousReading) : Math.max(0, reading);
  const amount =
    unitPrice != null && Number.isFinite(unitPrice)
      ? Math.round(copies * unitPrice * 100) / 100
      : null;
  return { copies, amount };
}
