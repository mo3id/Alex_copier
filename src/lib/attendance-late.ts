/**
 * Late minutes, from the employee's shift.
 *
 * The attendance row has always had a `lateMinutes` column, and nothing ever
 * wrote it: a record marked «متأخر» showed no delay, and the screen printed the
 * on-time label beside the late badge. The shift is the only rule the system
 * already holds — `Shift.startTime` and its `gracePeriod` — so the calculation
 * is exactly that: minutes past the shift start plus the grace, never negative.
 *
 * Nothing is invented here: an employee with no shift gets no number, and the
 * caller is expected to leave the column alone and say so.
 */
export interface ShiftWindow {
  /** "HH:MM" in Egypt local time. */
  startTime: string;
  /** Minutes after the start that are still on time. */
  gracePeriod: number;
}

/** Minutes between the shift start (plus grace) and the punch, floored at 0. */
export function lateMinutesFor(firstIn: Date | null | undefined, shift: ShiftWindow | null | undefined): number | null {
  if (!firstIn || !shift) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(String(shift.startTime ?? "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

  // The punch's own calendar day, read in Cairo, is the day the shift belongs
  // to; the shift start is placed on that same day.
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(firstIn);

  const startUtc = cairoWallClockToUtc(`${day}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`);
  if (!startUtc) return null;

  const grace = Number.isFinite(shift.gracePeriod) ? Math.max(0, shift.gracePeriod) : 0;
  const diff = Math.floor((firstIn.getTime() - (startUtc.getTime() + grace * 60_000)) / 60_000);
  return diff > 0 ? diff : 0;
}

/** A Cairo wall-clock string ("YYYY-MM-DDTHH:mm") as a UTC instant. */
function cairoWallClockToUtc(value: string): Date | null {
  const asIfUtc = new Date(`${value}:00Z`);
  if (Number.isNaN(asIfUtc.getTime())) return null;
  // Two passes: the offset depends on the instant, and the instant depends on
  // the offset (Egypt moves between +2 and +3).
  let guess = new Date(asIfUtc.getTime() - cairoOffsetMinutes(asIfUtc) * 60_000);
  guess = new Date(asIfUtc.getTime() - cairoOffsetMinutes(guess) * 60_000);
  return guess;
}

function cairoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    timeZoneName: "longOffset",
  }).formatToParts(at);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT+00:00";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + (match[3] ? Number(match[3]) : 0));
}
