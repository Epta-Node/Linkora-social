import { catalogs as shippedCatalogs, DEFAULT_LOCALE, type Locale } from "./locales";
import type { Catalog, MessageKey, MessageParams, PluralKey, Translator } from "./types";

type Registry = Readonly<Record<string, Catalog>>;

declare const __DEV__: boolean | undefined;

function isDev(): boolean {
  return typeof __DEV__ !== "undefined" ? __DEV__ : process.env.NODE_ENV !== "production";
}

const warned = new Set<string>();

/** Logs once per locale and key, and only in development builds. */
function warnMissing(locale: string, key: string, detail: string): void {
  if (!isDev()) return;
  const id = `${locale}:${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[i18n] Missing message "${key}" for locale "${locale}"; ${detail}.`);
}

/** Test helper: forget which missing keys were already reported. */
export function resetMissingKeyWarnings(): void {
  warned.clear();
}

function lookup(catalog: Catalog | undefined, key: string): string | undefined {
  let node: unknown = catalog;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** Fills `{name}` placeholders; unknown placeholders are left as written. */
export function interpolate(message: string, params?: MessageParams): string {
  if (!params) return message;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole
  );
}

/**
 * Picks the best shipped locale for a list of language tags, most preferred
 * first: an exact match (`pt-BR`), then the language alone (`pt`), else the
 * default.
 */
export function matchLocale(tags: readonly string[], registry: Registry = shippedCatalogs): string {
  const available = Object.keys(registry);
  const byLower = new Map(available.map((tag) => [tag.toLowerCase(), tag]));
  for (const raw of tags) {
    const tag = raw.replace(/_/g, "-").toLowerCase();
    const exact = byLower.get(tag);
    if (exact) return exact;
    const language = byLower.get(tag.split("-")[0] ?? "");
    if (language) return language;
  }
  return DEFAULT_LOCALE;
}

/** The device's preferred language tag, as far as the JS engine knows it. */
export function deviceLocaleTags(): string[] {
  try {
    const tag = Intl.DateTimeFormat().resolvedOptions().locale;
    return tag ? [tag] : [];
  } catch {
    return [];
  }
}

export function createTranslator(locale: string, registry: Registry = shippedCatalogs): Translator {
  const active = registry[locale] ? locale : DEFAULT_LOCALE;
  const catalog = registry[active];
  const fallback = registry[DEFAULT_LOCALE];
  const pluralRules = (() => {
    try {
      return new Intl.PluralRules(active);
    } catch {
      return null;
    }
  })();

  function resolve(key: string): string {
    const own = lookup(catalog, key);
    if (own !== undefined) return own;
    const base = active === DEFAULT_LOCALE ? undefined : lookup(fallback, key);
    if (base !== undefined) {
      warnMissing(active, key, `using "${DEFAULT_LOCALE}"`);
      return base;
    }
    warnMissing(active, key, "showing the key");
    return key;
  }

  return {
    locale: active,
    t(key: MessageKey, params?: MessageParams) {
      return interpolate(resolve(key), params);
    },
    plural(key: PluralKey, count: number, params?: MessageParams) {
      // The locale's plural category for `count` ("one" for 1 in English);
      // categories the catalog has no form for read `other`.
      const category = pluralRules?.select(count) ?? (count === 1 ? "one" : "other");
      const wanted = `${key}.${category}`;
      const known = lookup(catalog, wanted) !== undefined || lookup(fallback, wanted) !== undefined;
      return interpolate(resolve(known ? wanted : `${key}.other`), { count, ...params });
    },
  };
}

export type { Locale };
