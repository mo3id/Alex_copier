/**
 * When this build was made, and from which commit.
 *
 * Both values are stamped at build time (see next.config.ts) from what Vercel
 * provides for the deployment, so the screen reports the build that is actually
 * serving and two deployments can be told apart at a glance. Nothing here reads
 * a clock in the browser: a "last updated" that moves on its own is worse than
 * none, because it hides which build is live.
 */
const BUILD_TIME = process.env.NEXT_PUBLIC_BUILD_TIME ?? "";
const BUILD_COMMIT = process.env.NEXT_PUBLIC_BUILD_COMMIT_SHORT ?? "";

export function buildInfoLabel(locale: string): string {
  const commit = BUILD_COMMIT || "—";
  const time = BUILD_TIME ? new Date(BUILD_TIME) : null;
  // Date and time are formatted apart and joined with a comma: one DateTimeFormat
  // call on its own inserts a word between them ("19 ديسمبر 2026 في 9:59 ص"), and
  // the stamp reads as one line, the way a voucher date does.
  const stamp =
    time && !Number.isNaN(time.getTime())
      ? [
          new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
            timeZone: "Africa/Cairo",
            day: "numeric",
            month: "long",
            year: "numeric",
          }).format(time),
          new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
            timeZone: "Africa/Cairo",
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
          }).format(time),
        ].join(locale === "ar" ? "، " : ", ")
      : "—";
  return locale === "ar"
    ? `آخر تحديث: ${stamp} — إصدار ${commit}`
    : `Last updated: ${stamp} — build ${commit}`;
}

/** The commit this build came from, for the tooltip and for support. */
export function buildCommit(): string {
  return BUILD_COMMIT || "—";
}
