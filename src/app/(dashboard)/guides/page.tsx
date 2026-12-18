"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BookOpen,
  Database,
  ListOrdered,
  MapPin,
  Search,
} from "lucide-react";
import { useI18n } from "@/i18n/context";
import { guides } from "@/lib/guides-content";
import { formatNumberAr } from "@/lib/format-number";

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
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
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
    </div>
  );
}

export default function GuidesPage() {
  const { locale, dir } = useI18n();
  const [query, setQuery] = useState("");
  /** Which part of the contents is on screen; empty means all of it. */
  const [category, setCategory] = useState("");
  const content = guides[locale];

  /** The table of contents: one entry per category, in the order they appear. */
  const categories = useMemo(
    () => Array.from(new Set(content.sections.map((section) => section.category))),
    [content.sections],
  );

  const sections = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return content.sections.filter((section) => {
      if (category && section.category !== category) return false;
      if (!needle) return true;
      return [
        section.category,
        section.title,
        section.summary,
        ...section.screens,
        ...section.steps,
        ...section.effects,
        section.note || "",
      ].some((value) => value.toLocaleLowerCase().includes(needle));
    });
  }, [content.sections, query, category]);

  return (
    <div dir={dir} className="space-y-5">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-indigo-50 p-3 text-indigo-600">
            <BookOpen size={22} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{content.title}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">{content.subtitle}</p>
          </div>
        </div>
        <div className="shrink-0 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700">
          {content.count}: {formatNumberAr(sections.length)}
        </div>
      </div>

      <nav
        aria-label={locale === "ar" ? "فهرس الشروحات" : "Guides contents"}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <p className="mb-3 text-sm font-semibold text-slate-700">
          {locale === "ar" ? "الفهرس" : "Contents"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCategory("")}
            aria-pressed={category === ""}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              category === ""
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {locale === "ar" ? "الكل" : "All"}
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
            onChange={(event) => setQuery(event.target.value)}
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
            <article
              key={section.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="mb-5">
                <span className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                  {section.category}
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

              {section.note ? (
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-800">
                  <AlertTriangle size={17} className="mt-1 shrink-0" />
                  <div>
                    <span className="font-semibold">{content.noteLabel}: </span>
                    <span>{section.note}</span>
                  </div>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
