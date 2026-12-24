"use client";

import { createContext, useContext, useEffect, useState, useCallback, useSyncExternalStore, type ReactNode } from "react";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";
import { setErrorLocale } from "@/lib/client-errors";

type Locale = "ar" | "en";

/** A dictionary lookup: the key, plus optional values for its {p1}, {p2}… slots. */
export type TFn = (key: string, params?: Record<string, string | number | null | undefined>) => string;

const translations: Record<Locale, Record<string, unknown>> = { ar, en };

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: TFn;
  dir: "rtl" | "ltr";
}

const I18nContext = createContext<I18nContextValue | null>(null);

function getNestedValue(obj: unknown, path: string): string {
  if (!path || typeof path !== "string") return "";
  const keys = path.split(".");
  let current: unknown = obj;
  for (const key of keys) {
    if (current === null || current === undefined) return path;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "string" ? current : path;
}

function readLocaleFromStorage(): Locale {
  if (typeof window === "undefined") return "ar";
  try {
    const stored = localStorage.getItem("locale");
    if (stored === "ar" || stored === "en") return stored;
  } catch {
    // Storage can be blocked (private mode, a locked-down browser). The
    // language then falls back to Arabic, which is the default anyway.
  }
  return "ar";
}

/**
 * The chosen language also goes into a cookie. The server cannot read
 * localStorage, and the root layout needs the language before it paints to set
 * the document title, the description and the html lang/dir.
 */
const LOCALE_COOKIE = "locale";

function writeLocaleCookie(locale: Locale) {
  if (typeof document === "undefined") return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
}

let listeners: Array<() => void> = [];
function emitLocaleChange() {
  for (const l of listeners) l();
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [, setTick] = useState(0);

  const locale = useSyncExternalStore(
    (onStoreChange) => {
      listeners.push(onStoreChange);
      return () => {
        listeners = listeners.filter((l) => l !== onStoreChange);
      };
    },
    readLocaleFromStorage,
    () => "ar" as Locale,
  );

  const setLocale = useCallback((newLocale: Locale) => {
    try {
      localStorage.setItem("locale", newLocale);
    } catch {
      // The cookie below still carries the choice to the server; only the
      // browser copy is lost, so the screen keeps working.
    }
    document.documentElement.dir = newLocale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = newLocale;
    writeLocaleCookie(newLocale);
    emitLocaleChange();
    setTick((t) => t + 1);
  }, []);

  const t = useCallback((key: string, params?: Record<string, string | number | null | undefined>): string => {
    if (!key || typeof key !== "string") return "";
    const value = getNestedValue(translations[locale], key);
    if (!params) return value;
    const filled = value.replace(/\{(\w+)\}/g, (match, name: string) => (params[name] !== undefined ? String(params[name]) : match));
    // A placeholder that stands for nothing («اتحفظ {p1} العميل» on a create)
    // leaves two spaces behind; one space is what the sentence means.
    return filled.replace(/[ \t]{2,}/g, " ").trim();
  }, [locale]);

  // Someone who picked a language before the cookie existed still gets a
  // server-rendered page in that language: the stored choice is written once.
  useEffect(() => {
    writeLocaleCookie(readLocaleFromStorage());
  }, []);

  const dir = locale === "ar" ? "rtl" : "ltr";

  // Keep the error formatter in sync so failures are always shown in the
  // language the user is currently browsing in (Arabic by default).
  setErrorLocale(locale);

  return (
    <I18nContext.Provider value={{ locale, setLocale, t, dir }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}
