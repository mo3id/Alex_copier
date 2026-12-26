"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFloating, offset, flip, shift, size, autoUpdate } from "@floating-ui/react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { useI18n } from "@/i18n/context";
import {
  SELECT_PANEL_Z,
  clampBelowHeader,
  panelKeyAction,
  triggerKeyAction,
} from "@/lib/select-keyboard";

export interface SearchableOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  dropdownClassName?: string;
  id?: string;
  disabledValues?: string[];
  /**
   * Server-side search. When set, the list is fetched as the user types instead
   * of filtering a table that was loaded up front, so a picker no longer costs
   * the whole customer or machine table on every page load.
   */
  remoteSearch?: (query: string) => Promise<SearchableOption[]>;
  /** Label of the current value when the remote list does not hold it yet. */
  valueLabel?: string;
  /**
   * The field's label, for a screen reader. The visible label in the form is
   * not tied to this control by an id, so without it the field is announced as
   * an unnamed button.
   */
  ariaLabel?: string;
  /**
   * The id of the visible label that belongs to this field. When it is set the
   * control takes its name from that label element, so the name is the text the
   * person reads on screen rather than a string kept in step by hand.
   */
  labelledBy?: string;
}

function normalize(s: string) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .trim();
}

const MAX_RENDER = 100;

export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder: placeholderProp,
  searchPlaceholder: searchPlaceholderProp,
  emptyText: emptyTextProp,
  disabled,
  required,
  className = "",
  dropdownClassName = "",
  id,
  disabledValues,
  remoteSearch,
  valueLabel,
  ariaLabel,
  labelledBy,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  // Which row the list should start on when it opens from the keyboard.
  const openHighlight = useRef(0);
  // What the size middleware capped the list at, so the header clamp can put
  // that cap back when it is not the one shrinking the list.
  const sizedMaxHeight = useRef("");
  const reactId = useId();
  const inputId = id || `ss-${reactId.replace(/:/g, "")}`;
  const { t, dir } = useI18n();
  const placeholder = placeholderProp ?? t("ui.choose");
  const searchPlaceholder = searchPlaceholderProp ?? t("ui.search");
  const emptyText = emptyTextProp ?? t("ui.noResults");

  const { refs, floatingStyles } = useFloating({
    open,
    placement: dir === "rtl" ? "bottom-end" : "bottom-start",
    strategy: "fixed",
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableWidth, availableHeight, elements }) {
          const refEl = elements.reference;
          const refWidth = refEl instanceof HTMLElement ? refEl.clientWidth : 0;
          const cap = `${Math.min(availableHeight, 320)}px`;
          sizedMaxHeight.current = cap;
          Object.assign(elements.floating.style, {
            width: `${Math.max(refWidth, Math.min(availableWidth, 448))}px`,
            maxHeight: cap,
          });
        },
      }),
      {
        // The list is positioned against the viewport, so a field near the top
        // could open the list over the page header. Push it below the header
        // and cap it there instead.
        name: "avoidHeader",
        fn(state) {
          const header = typeof document === "undefined" ? null : document.querySelector("header");
          if (!header) return {};
          const clamped = clampBelowHeader({
            top: state.y,
            height: state.rects.floating.height,
            headerBottom: header.getBoundingClientRect().bottom,
            viewportHeight: window.innerHeight,
          });
          const floating = state.elements.floating as HTMLElement;
          if (floating) {
            floating.style.maxHeight =
              clamped.maxHeight === state.rects.floating.height
                ? sizedMaxHeight.current
                : `${clamped.maxHeight}px`;
          }
          return clamped.top === state.y ? {} : { y: clamped.top };
        },
      },
    ],
    whileElementsMounted: autoUpdate,
  });

  const isRemote = typeof remoteSearch === "function";
  const remoteSearchRef = useRef(remoteSearch);
  useEffect(() => {
    remoteSearchRef.current = remoteSearch;
  }, [remoteSearch]);
  const [remoteOptions, setRemoteOptions] = useState<SearchableOption[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  // A picker whose request failed looked exactly like a picker with no matches:
  // an empty list and no word about it. The reader kept typing into a dead box.
  const [remoteError, setRemoteError] = useState(false);
  const [remoteRetry, setRemoteRetry] = useState(0);
  const remoteSeq = useRef(0);

  const selected = useMemo(() => {
    const found = options.find((o) => o.value === value) ?? remoteOptions.find((o) => o.value === value);
    if (found) return found;
    return value && valueLabel ? { value, label: valueLabel } : undefined;
  }, [options, remoteOptions, value, valueLabel]);

  const filtered = useMemo(() => {
    if (isRemote) return remoteOptions;
    const q = normalize(query);
    if (!q) return options;
    return options.filter((o) => normalize(o.label).includes(q));
  }, [isRemote, remoteOptions, options, query]);

  // One request per keystroke at most, and the last one wins: a slow answer to
  // an older query must not overwrite the list for the query on screen.
  useEffect(() => {
    if (!isRemote || !open) return;
    const load = remoteSearchRef.current;
    if (!load) return;
    const seq = ++remoteSeq.current;
    setRemoteLoading(true);
    setRemoteError(false);
    const timer = window.setTimeout(() => {
      void load(query)
        .then((rows) => {
          if (seq !== remoteSeq.current) return;
          setRemoteOptions(Array.isArray(rows) ? rows : []);
          setRemoteLoading(false);
        })
        .catch(() => {
          if (seq !== remoteSeq.current) return;
          setRemoteOptions([]);
          setRemoteLoading(false);
          setRemoteError(true);
        });
    }, query ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [isRemote, open, query, remoteRetry]);

  const [renderLimit, setRenderLimit] = useState(MAX_RENDER);
  const visible = useMemo(() => filtered.slice(0, renderLimit), [filtered, renderLimit]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(target) && floatingRef.current && !floatingRef.current.contains(target)) {
        setOpen(false);
        setQuery("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
        // Escape must put the focus back on the field: the list is a portal, so
        // closing it while the search box has the focus dropped the user on the
        // page body with no idea where they were.
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const start = openHighlight.current;
      openHighlight.current = 0;
      requestAnimationFrame(() => {
        setHighlight(start);
        searchRef.current?.focus();
      });
    } else {
      requestAnimationFrame(() => setQuery(""));
    }
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const el = list.querySelector<HTMLElement>(`[data-index="${highlight}"]`);
    if (!el) return;
    const top = el.offsetTop - list.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [highlight]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };

  const handleToggle = () => {
    if (disabled) return;
    setOpen((o) => !o);
  };

  const dropdown = open && !disabled && createPortal(
    <div
      ref={(el) => {
        floatingRef.current = el;
        refs.setFloating(el);
      }}
      style={{ ...floatingStyles, zIndex: SELECT_PANEL_Z }}
      className={`overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl ${dropdownClassName}`}
      onKeyDown={(e) => {
        const action = panelKeyAction(e.key, highlight, visible.length, (i) =>
          Boolean(disabledValues?.includes(visible[i]?.value)),
        );
        if (!action) return;
        if (action.kind === "move") {
          e.preventDefault();
          setHighlight(action.highlight);
        } else if (action.kind === "pick") {
          e.preventDefault();
          const target = visible[highlight];
          if (target) pick(target.value);
        } else if (action.kind === "close") {
          // Tab is left to the browser so the focus moves on by itself.
          if (e.key === "Escape") e.preventDefault();
          setOpen(false);
          setQuery("");
          if (action.restoreFocus) triggerRef.current?.focus();
        }
      }}
    >
      <div className="border-b border-gray-100 p-2">
        <div className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setHighlight(0);
            }}
            role="combobox"
            aria-expanded={open}
            aria-controls={`${inputId}-listbox`}
            aria-autocomplete="list"
            aria-activedescendant={visible.length > 0 ? `${inputId}-opt-${highlight}` : undefined}
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            className="w-full rounded-lg border border-gray-200 bg-slate-50 py-2 pe-3 ps-8 text-sm focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600"
              aria-label={t("ui.clearTheSearch")}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div
        ref={listRef}
        id={`${inputId}-listbox`}
        role="listbox"
        aria-labelledby={inputId}
        className="max-h-56 overflow-y-auto overscroll-contain p-1.5 sidebar-scroll"
      >
        <div
          role="option"
          aria-selected={!value}
          data-index={-1}
          onClick={() => pick("")}
          className={`flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm transition hover:bg-blue-50 ${
            !value ? "bg-blue-50 font-medium text-blue-700" : "text-slate-500"
          }`}
        >
          <span>{placeholder}</span>
          {!value && <Check size={15} className="text-blue-600" />}
        </div>

        {visible.map((opt, i) => {
          const active = opt.value === value;
          const isDisabled = disabledValues?.includes(opt.value);
          return (
            <div
              key={opt.value}
              id={`${inputId}-opt-${i}`}
              role="option"
              aria-selected={active}
              aria-disabled={isDisabled}
              data-index={i}
              onClick={() => !isDisabled && pick(opt.value)}
              onMouseEnter={() => !isDisabled && setHighlight(i)}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition ${
                i === highlight && !isDisabled ? "bg-blue-50" : ""
              } ${active ? "font-medium text-blue-700" : "text-slate-800"} ${
                isDisabled ? "cursor-not-allowed opacity-40" : ""
              }`}
              title={opt.label}
            >
              <span className="flex-1 truncate">{opt.label}</span>
              {active && <Check size={15} className="shrink-0 text-blue-600" />}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="px-3 py-6 text-center text-sm text-gray-400">
            {remoteError ? (
              <span className="flex flex-col items-center gap-2">
                <span className="text-rose-600">{t("ui.couldNotLoadTheList")}</span>
                <button
                  type="button"
                  className="font-medium text-blue-600 hover:underline"
                  onClick={(event) => {
                    event.stopPropagation();
                    setRemoteRetry((n) => n + 1);
                  }}
                >
                  {t("common.retry")}
                </button>
              </span>
            ) : isRemote && remoteLoading ? (
              t("ui.searching")
            ) : (
              emptyText
            )}
          </div>
        )}
        {filtered.length > visible.length && (
          <div className="px-3 py-2 text-center text-xs text-gray-400">
            {t("ui.showingP1OfP2Type", { p1: visible.length, p2: filtered.length })}
            <button type="button" onClick={() => setRenderLimit((n) => n + MAX_RENDER)} className="font-medium text-blue-600 hover:underline">
              {t("ui.showMore")}
            </button>
          </div>
        )}
      </div>

      {filtered.length > 0 && (
        <div role="status" className="border-t border-gray-100 bg-slate-50 px-3 py-1.5 text-xs text-gray-400">
          {t("ui.p1Results", { p1: filtered.length })}
        </div>
      )}
    </div>,
    document.body
  );

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      {required && (
        <input
          id={`${inputId}-req`}
          required
          value={value}
          onChange={() => {}}
          className="pointer-events-none absolute h-0 w-0 opacity-0"
          tabIndex={-1}
          aria-hidden
        />
      )}
      <div
        id={inputId}
        ref={(el) => {
          rootRef.current = el;
          triggerRef.current = el;
          refs.setReference(el);
        }}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${inputId}-listbox`}
        aria-disabled={disabled}
        aria-label={labelledBy ? undefined : ariaLabel}
        aria-labelledby={labelledBy}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (disabled) return;
          const action = triggerKeyAction(e.key, visible.length, Boolean(value));
          if (!action) return;
          e.preventDefault();
          if (action.kind === "toggle") {
            handleToggle();
          } else if (action.kind === "clear") {
            pick("");
          } else {
            openHighlight.current = action.highlight;
            setOpen(true);
          }
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          disabled ? "cursor-not-allowed opacity-50" : ""
        } ${selected ? "text-slate-900" : "text-gray-400"}`}
      >
        {/* A long product name is the line's identity: it wraps to a second line
            and carries the whole name in a tooltip, instead of being cut to
            «حبر كيوسيرا 200جرام اح…» where the rest can never be read. */}
        <span
          className="line-clamp-2 flex-1 text-start leading-5"
          title={selected ? selected.label : undefined}
        >
          {selected ? selected.label : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {/* A span, not a button: a button inside the field would be an
              interactive control nested in another. The keyboard clears the
              field with Backspace or Delete, and the list's own row clears it
              too, so this stays a mouse affordance only. */}
          {value && !disabled && (
            <span
              aria-hidden
              title={t("ui.clearTheSelection")}
              onClick={(e) => {
                e.stopPropagation();
                pick("");
              }}
              className="cursor-pointer rounded p-0.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
            >
              <X size={14} />
            </span>
          )}
          <ChevronDown
            size={16}
            className={`text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </div>
      {dropdown}
    </div>
  );
}
