/**
 * One place that decides what a section looks like.
 *
 * Colour is meaning, not decoration: the treasury is always the same green, the
 * money owed to us is always the same amber, payroll is always the same violet,
 * on every screen of the app. A section that changes colour between pages makes
 * the reader re-learn the page; a section that keeps its colour lets them find
 * it by glance.
 *
 * Everything a section needs lives here — icon, tint, border, icon colour — so
 * rolling the same look onto the other pages is one import and one prop, not a
 * hunt through hardcoded classes.
 *
 * Contrast: every surface is the 50-step of its hue at half strength with the
 * body text at slate-800/900, which clears WCAG AA for normal text; the figure
 * stays the darkest, largest thing in the box.
 */
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  BookOpen,
  Building2,
  FileText,
  Package,
  PiggyBank,
  Scale,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/** One stroke weight for every icon in the app, so the set reads as one family. */
export const ICON_STROKE = 1.75;

export type SectionKey =
  | "cash"
  | "companyTreasury"
  | "receivables"
  | "sales"
  | "stock"
  | "suppliers"
  | "payroll"
  | "investors"
  | "contracts"
  | "alerts"
  | "discrepancies"
  | "guides"
  | "reports";

export interface SectionTheme {
  icon: LucideIcon;
  /** The card's fill — very light, so the figures stay the loudest thing. */
  surface: string;
  border: string;
  /** Icon and small accents. */
  accent: string;
  /** A solid chip for pills and legend dots of the same section. */
  chip: string;
}

export const SECTION_THEME: Record<SectionKey, SectionTheme> = {
  cash: {
    icon: Banknote,
    surface: "bg-emerald-50/50",
    border: "border-emerald-100",
    accent: "text-emerald-700",
    chip: "bg-emerald-100 text-emerald-800",
  },
  companyTreasury: {
    icon: Building2,
    surface: "bg-teal-50/50",
    border: "border-teal-100",
    accent: "text-teal-700",
    chip: "bg-teal-100 text-teal-800",
  },
  receivables: {
    icon: Users,
    surface: "bg-amber-50/50",
    border: "border-amber-100",
    accent: "text-amber-700",
    chip: "bg-amber-100 text-amber-800",
  },
  sales: {
    icon: TrendingUp,
    surface: "bg-sky-50/50",
    border: "border-sky-100",
    accent: "text-sky-700",
    chip: "bg-sky-100 text-sky-800",
  },
  stock: {
    icon: Package,
    surface: "bg-indigo-50/50",
    border: "border-indigo-100",
    accent: "text-indigo-700",
    chip: "bg-indigo-100 text-indigo-800",
  },
  suppliers: {
    icon: Truck,
    surface: "bg-rose-50/50",
    border: "border-rose-100",
    accent: "text-rose-700",
    chip: "bg-rose-100 text-rose-800",
  },
  payroll: {
    icon: Wallet,
    surface: "bg-violet-50/50",
    border: "border-violet-100",
    accent: "text-violet-700",
    chip: "bg-violet-100 text-violet-800",
  },
  investors: {
    icon: PiggyBank,
    surface: "bg-fuchsia-50/50",
    border: "border-fuchsia-100",
    accent: "text-fuchsia-700",
    chip: "bg-fuchsia-100 text-fuchsia-800",
  },
  contracts: {
    icon: FileText,
    surface: "bg-cyan-50/50",
    border: "border-cyan-100",
    accent: "text-cyan-700",
    chip: "bg-cyan-100 text-cyan-800",
  },
  alerts: {
    icon: AlertTriangle,
    surface: "bg-orange-50/50",
    border: "border-orange-100",
    accent: "text-orange-700",
    chip: "bg-orange-100 text-orange-800",
  },
  guides: {
    icon: BookOpen,
    surface: "bg-slate-50/70",
    border: "border-slate-200",
    accent: "text-slate-700",
    chip: "bg-slate-200 text-slate-800",
  },
  reports: {
    icon: BarChart3,
    surface: "bg-slate-50/70",
    border: "border-slate-200",
    accent: "text-slate-700",
    chip: "bg-slate-200 text-slate-800",
  },
  discrepancies: {
    icon: Scale,
    surface: "bg-slate-50",
    border: "border-slate-200",
    accent: "text-slate-700",
    chip: "bg-slate-200 text-slate-800",
  },
};

/** The section a strip tile belongs to, so the tile and its card share a colour. */
export const TOP_TILE_SECTION: Record<string, SectionKey> = {
  cash: "cash",
  today: "cash",
  receivable: "receivables",
  payable: "suppliers",
  profit: "sales",
  discrepancies: "discrepancies",
};
