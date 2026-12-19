"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFloating, offset, flip, shift, size, autoUpdate } from "@floating-ui/react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { useI18n } from "@/i18n/context";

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
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLElement | null>(null);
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
          Object.assign(elements.floating.style, {
            width: `${Math.max(refWidth, Math.min(availableWidth, 448))}px`,
            maxHeight: `${Math.min(availableHeight, 320)}px`,
          });
        },
      }),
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
    const timer = window.setTimeout(() => {
      void load(query)
        .then((rows) => {
          if (seq !== remoteSeq.current) return;
          setRemoteOptions(Array.isArray(rows) ? rows : []);
          setRemoteLoading(false);
        })
        .catch(() => {
          if (seq === remoteSeq.current) setRemoteLoading(false);
        });
    }, query ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [isRemote, open, query]);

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
      requestAnimationFrame(() => {
        setHighlight(0);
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
  };

  const handleToggle = () => {
    if (disabled) return;
    setOpen((o) => !o);
  };

  const handleOpen = () => {
    if (disabled || open) return;
    setOpen(true);
  };

  const dropdown = open && !disabled && createPortal(
    <div
      ref={(el) => {
        floatingRef.current = el;
        refs.setFloating(el);
      }}
      style={{ ...floatingStyles, zIndex: 80 }}
      className={`overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl ${dropdownClassName}`}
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
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHighlight((h) => Math.min(h + 1, visible.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHighlight((h) => Math.max(h - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const target = visible[highlight];
                if (target && !disabledValues?.includes(target.value)) pick(target.value);
              }
            }}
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
            {isRemote && remoteLoading ? t("ui.searching") : emptyText}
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
        <div className="border-t border-gray-100 bg-slate-50 px-3 py-1.5 text-xs text-gray-400">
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
          refs.setReference(el);
        }}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${inputId}-listbox`}
        aria-disabled={disabled}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleToggle();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            handleOpen();
          }
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          disabled ? "cursor-not-allowed opacity-50" : ""
        } ${selected ? "text-slate-900" : "text-gray-400"}`}
      >
        <span className="flex-1 truncate text-start">
          {selected ? selected.label : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value && !disabled && (
            <button
              type="button"
              aria-label={t("ui.clearTheSelection")}
              onClick={(e) => {
                e.stopPropagation();
                pick("");
              }}
              className="rounded p-0.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
            >
              <X size={14} />
            </button>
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
