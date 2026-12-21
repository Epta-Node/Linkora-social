import type { Catalog } from "../types";
import { en } from "./en";

/**
 * Every locale the app ships (#2076).
 *
 * Adding a locale is a catalog change only:
 *   1. copy ./en.ts to ./<tag>.ts and translate the values
 *      (type it as `Catalog`, so a misspelt key is a type error);
 *   2. add it to this object.
 * Screens read messages through `useI18n()` and need no change; the device
 * language picks the locale and Settings lists every entry here.
 */
export const catalogs = {
  en,
} as const satisfies Record<string, Catalog>;

export type Locale = keyof typeof catalogs;

/** Fallback for any message a locale does not have. */
export const DEFAULT_LOCALE: Locale = "en";

export const LOCALES = Object.keys(catalogs) as Locale[];
