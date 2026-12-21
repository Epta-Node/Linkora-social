import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { catalogs, LOCALES, type Locale } from "./locales";
import { createTranslator, deviceLocaleTags, matchLocale } from "./translate";
import type { Translator } from "./types";

/** AsyncStorage key of a language the user picked in Settings. */
export const LOCALE_STORAGE_KEY = "linkora.i18n.locale";

export interface I18nValue extends Translator {
  /** Every shipped locale with its own name, for a language picker. */
  readonly locales: ReadonlyArray<{ readonly locale: Locale; readonly name: string }>;
  /** Switches language and remembers the choice on this device. */
  setLocale(locale: Locale): Promise<void>;
}

const LOCALE_NAMES = LOCALES.map((locale) => ({
  locale,
  name: catalogs[locale].meta.languageName,
}));

function valueFor(locale: string, setLocale: I18nValue["setLocale"]): I18nValue {
  const translator = createTranslator(locale);
  return {
    locale: translator.locale,
    t: translator.t,
    plural: translator.plural,
    locales: LOCALE_NAMES,
    setLocale,
  };
}

// Screens rendered without the provider (unit tests, previews) still get
// messages, in the device language.
const I18nContext = createContext<I18nValue>(
  valueFor(matchLocale(deviceLocaleTags()), async () => {})
);

export function I18nProvider({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  /** Overrides the device language, e.g. in tests. */
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<string>(
    () => initialLocale ?? matchLocale(deviceLocaleTags())
  );

  useEffect(() => {
    if (initialLocale) return;
    let active = true;
    AsyncStorage.getItem(LOCALE_STORAGE_KEY)
      .then((saved) => {
        if (active && saved && saved in catalogs) setLocaleState(saved);
      })
      .catch(() => {
        // Unreadable preference: keep the device language.
      });
    return () => {
      active = false;
    };
  }, [initialLocale]);

  const setLocale = useCallback(async (next: Locale) => {
    setLocaleState(next);
    await AsyncStorage.setItem(LOCALE_STORAGE_KEY, next);
  }, []);

  const value = useMemo(() => valueFor(locale, setLocale), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Messages for the active language: `const { t, plural } = useI18n();`. */
export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
