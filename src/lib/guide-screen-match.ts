/**
 * Which screen a guide is talking about, and therefore which of its own buttons
 * and fields the guide may quote.
 *
 * A guide names its screens the way a person would: «المستخدمون / الأدوار
 * والصلاحيات»، «دفتر اليومية وميزان المراجعة ← تبويب ميزان المراجعة»، «كل
 * الشاشات». The names are matched against the sidebar, longest name first, so
 * «دفتر اليومية» wins over a shorter name inside the same phrase. A guide about
 * a concept (a rule that applies everywhere) matches nothing, and it stays
 * without a buttons list rather than borrowing another screen's.
 */
import { NAV_LABEL_ROUTE, SCREEN_LABELS_BY_ROUTE, type ScreenLabels } from "@/lib/guide-screen-labels";

const SEPARATORS = /\s*(?:←|\/|،|,|\||·)\s*/;

const knownLabels = Object.keys(NAV_LABEL_ROUTE).sort((a, b) => b.length - a.length);

/**
 * Names a guide uses for a screen the sidebar calls something else. Each one
 * points at the page that really holds that screen — the payroll sheets live
 * under the HR screen, and the manual adjustment entry is a tab of the journal.
 */
const ALIASES: Record<string, string> = {
  "الرواتب": "/hr/payroll",
  "تفاصيل كشف الرواتب": "/hr/payroll",
  "كشف الرواتب": "/hr/payroll",
  "المحاسبة": "/accounting/journal",
  "قيد تسوية يدوي": "/accounting/journal",
  "ميزان المراجعة": "/accounting/journal",
};

/** The route the guide's screens point at, or null when it names a concept. */
export function guideRoute(screens: string[]): string | null {
  const candidates = screens
    .flatMap((screen) => screen.split(SEPARATORS))
    .map((part) => part.trim())
    .filter(Boolean);
  // Exact names first: a screen named as the sidebar names it is unambiguous.
  for (const candidate of candidates) {
    const route = NAV_LABEL_ROUTE[candidate] ?? ALIASES[candidate];
    if (route && SCREEN_LABELS_BY_ROUTE[route]) return route;
  }
  // Then the longest sidebar name the phrase contains.
  for (const candidate of candidates) {
    for (const label of knownLabels) {
      if (candidate.includes(label)) {
        const route = NAV_LABEL_ROUTE[label];
        if (SCREEN_LABELS_BY_ROUTE[route]) return route;
      }
    }
  }
  return null;
}

/** The buttons and fields the guide may quote, or null when it names no screen. */
export function guideScreenLabels(screens: string[]): { route: string; labels: ScreenLabels } | null {
  const route = guideRoute(screens);
  if (!route) return null;
  const labels = SCREEN_LABELS_BY_ROUTE[route];
  if (!labels || (!labels.buttons.length && !labels.fields.length)) return null;
  return { route, labels };
}
