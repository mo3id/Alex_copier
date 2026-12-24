"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BookOpen,
  Database,
  FormInput,
  ListOrdered,
  MapPin,
  MousePointerClick,
  Search,
} from "lucide-react";
import { useI18n } from "@/i18n/context";
import { guides } from "@/lib/guides-content";
import { guideCategory, guideShelfOrder } from "@/lib/guide-categories";
import { NAV_LABEL_ROUTE, SCREEN_LABELS_BY_ROUTE } from "@/lib/guide-screen-labels";
import { START_HERE } from "@/lib/guides-start-here";
import { formatNumberByLocale } from "@/lib/format-number";
import { Panel, PanelBox, SectionIcon } from "@/components/design/PageSurface";

function GuideList({
  label,
  items,
  icon,
  ordered,
}: {
  label: string;
  items: string[];
  icon: ReactNode;
  ordered?: boolean;
}) {
  const List = ordered ? "ol" : "ul";
  return (
    <PanelBox className="p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700">
        {icon}
        <span>{label}</span>
      </div>
      <List className="space-y-2 text-sm leading-7 text-slate-600">
        {items.map((item, index) => (
          <li key={`${label}-${index}`} className="flex gap-2">
            {ordered ? (
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[11px] font-bold text-sky-700">
                {index + 1}
              </span>
            ) : (
              <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" />
            )}
            <span>{item}</span>
          </li>
        ))}
      </List>
    </PanelBox>
  );
}


export default function GuidesPage() {
  const { locale, dir, t } = useI18n();
  const [query, setQuery] = useState("");
  /** Which part of the contents is on screen; empty means all of it. */
  const [category, setCategory] = useState("");
  /**
   * The guides a «ابدأ من هنا» tile opens. The tile used to drop a word into the
   * search box, so «فاتورة بيع» gave four explanations and «مرتجع مبيعات»
   * searched for «مرتجع» alone and gave twenty, half of them unrelated — while
   * the page promised the reader would see that one explanation.
   */
  const [focusedIds, setFocusedIds] = useState<string[] | null>(null);
  const content = guides[locale];

  /** The table of contents: one entry per category, in the order they appear. */
  const categories = useMemo(
    // One shelf per kind of work: thirty overlapping categories became a list a
    // person can scan (see guide-categories).
    () => guideShelfOrder(content.sections.map((section) => section.category)),
    [content.sections],
  );

  const sections = useMemo(() => {
    if (focusedIds && focusedIds.length > 0) {
      return content.sections.filter((section) => focusedIds.includes(section.id));
    }
    const needle = query.trim().toLocaleLowerCase();
    return content.sections.filter((section) => {
      if (category && guideCategory(section.category) !== category) return false;
      if (!needle) return true;
      return [
        guideCategory(section.category),
        section.title,
        section.summary,
        ...section.screens,
        ...section.steps,
        ...section.effects,
        section.note || "",
      ].some((value) => value.toLocaleLowerCase().includes(needle));
    });
  }, [content.sections, query, category, focusedIds]);

  const startHere = START_HERE[locale] ?? START_HERE.ar;

  return (
    <div dir={dir} className="space-y-5">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3">
          <SectionIcon section="guides" />
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{content.title}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">{content.subtitle}</p>
          </div>
        </div>
        <div className="shrink-0 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700">
          {content.count}: {formatNumberByLocale(sections.length, locale, { maximumFractionDigits: 0 })}
        </div>
      </div>

      {focusedIds && focusedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold text-slate-700">
            {t("guides.showingOne", { p1: sections.map((section) => section.title).join(t("ui.listSeparator")) })}
          </p>
          <button
            type="button"
            onClick={() => setFocusedIds(null)}
            className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            {t("guides.backToAll")}
          </button>
        </div>
      )}

      <section className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 shadow-sm sm:p-5">
        <h2 className="text-base font-bold text-slate-900">{startHere.title}</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">{startHere.hint}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {startHere.tasks.map((task) => (
            <button
              key={task.label}
              type="button"
              onClick={() => {
                setCategory("");
                setQuery("");
                setFocusedIds(task.ids);
              }}
              className="rounded-full border border-indigo-200 bg-white px-3.5 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              {task.label}
            </button>
          ))}
        </div>
      </section>

      <nav
        aria-label={t("guides.contentsNav")}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <p className="mb-3 text-sm font-semibold text-slate-700">
          {t("guides.contents")}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setCategory("");
              setFocusedIds(null);
            }}
            aria-pressed={category === ""}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              category === ""
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {t("guides.all")}
          </button>
          {categories.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setCategory(name)}
              aria-pressed={category === name}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                category === name
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      </nav>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
          <Search size={18} className="shrink-0 text-slate-400" />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (event.target.value.trim()) setFocusedIds(null);
            }}
            placeholder={content.search}
            aria-label={content.search}
            className="w-full bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
          />
        </label>
      </div>

      {sections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          {content.empty}
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {sections.map((section) => (
            <Panel
              key={section.id}
              section="guides"
              className="scroll-mt-24 p-5 sm:p-6"
            >
              <div className="mb-5">
                <span className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                  {guideCategory(section.category)}
                </span>
                <h2 className="mt-3 text-lg font-bold text-slate-900">{section.title}</h2>
                <p className="mt-1 text-sm leading-6 text-slate-500">{section.summary}</p>
              </div>

              {/* A long list (the error messages, the screen map) reads badly in
                  a third of the width, so those cards stack instead. */}
              <div className={`grid gap-4 ${section.steps.length > 8 ? "" : "md:grid-cols-3"}`}>
                <GuideList
                  label={content.screensLabel}
                  items={section.screens}
                  icon={<MapPin size={16} />}
                />
                <GuideList
                  label={content.stepsLabel}
                  items={section.steps}
                  icon={<ListOrdered size={16} />}
                  ordered
                />
                <GuideList
                  label={content.effectsLabel}
                  items={section.effects}
                  icon={<Database size={16} />}
                />
              </div>

              {(() => {
                // The names come from the screen's own source (see
                // guide-screen-labels), never from memory: a guide that says
                // «افتح سداد» sends the reader looking for a button that is not
                // there.
                const route = section.screens
                  .map((screen) => NAV_LABEL_ROUTE[screen.split("←")[0].trim()])
                  .find((path) => path && SCREEN_LABELS_BY_ROUTE[path]);
                const labels = route ? SCREEN_LABELS_BY_ROUTE[route] : undefined;
                if (!labels || (!labels.buttons.length && !labels.fields.length)) return null;
                return (
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    {labels.buttons.length > 0 && (
                      <GuideList label={content.buttonsLabel} items={labels.buttons} icon={<MousePointerClick size={16} />} />
                    )}
                    {labels.fields.length > 0 && (
                      <GuideList label={content.fieldsLabel} items={labels.fields} icon={<FormInput size={16} />} />
                    )}
                  </div>
                );
              })()}

              {section.note ? (
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-800">
                  <AlertTriangle size={17} className="mt-1 shrink-0" />
                  <div>
                    <span className="font-semibold">{content.noteLabel}: </span>
                    <span>{section.note}</span>
                  </div>
                </div>
              ) : null}
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
