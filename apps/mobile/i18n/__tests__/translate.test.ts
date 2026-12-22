/**
 * #2076 — typed message catalogs: lookup, placeholders, plurals, fallback
 * and missing-key warnings.
 */
import { catalogs, DEFAULT_LOCALE } from "../locales";
import { en } from "../locales/en";
import { createTranslator, interpolate, matchLocale, resetMissingKeyWarnings } from "../translate";
import type { Catalog, MessageKey } from "../types";

declare let __DEV__: boolean;

/** A half-translated locale, as a new catalog looks while work is in progress. */
const xx: Catalog = {
  meta: { languageName: "Pseudo" },
  tabs: { feed: "[Feed]" },
  explore: { results: { one: "[{count} hit]", other: "[{count} hits]" } },
};
const registry = { en, xx };

/** Every dotted key of a message tree. */
function keysOf(tree: object, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : keysOf(value, `${prefix}${key}.`)
  );
}

function valueAt(tree: object, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node as never)?.[part], tree);
}

const placeholders = (message: string) => (message.match(/\{\w+\}/g) ?? []).sort();

describe("createTranslator", () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    resetMissingKeyWarnings();
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
    __DEV__ = true;
  });

  it("reads messages from the English catalog", () => {
    const { t, locale } = createTranslator("en");
    expect(locale).toBe("en");
    expect(t("tabs.feed")).toBe("Feed");
    expect(t("pools.emptyTitle")).toBe("No community pools yet");
    expect(warn).not.toHaveBeenCalled();
  });

  it("fills placeholders", () => {
    const { t } = createTranslator("en");
    expect(t("pools.cardLabel", { name: "Creator Fund", balance: "20000 XLM" })).toBe(
      "Creator Fund, balance 20000 XLM"
    );
    expect(interpolate("{a} and {b}", { a: 1 })).toBe("1 and {b}");
    expect(interpolate("no params")).toBe("no params");
  });

  it("chooses the plural form for the count", () => {
    const { plural } = createTranslator("en");
    expect(plural("explore.results", 0)).toBe("0 results");
    expect(plural("explore.results", 1)).toBe("1 result");
    expect(plural("explore.results", 2)).toBe("2 results");
    expect(plural("feed.staleUpdated", 1)).toBe("Last updated 1 minute ago");
    expect(plural("feed.staleUpdated", 5)).toBe("Last updated 5 minutes ago");
  });

  it("uses a locale's own messages and falls back to English for missing ones", () => {
    const { t, plural, locale } = createTranslator("xx", registry);
    expect(locale).toBe("xx");
    expect(t("tabs.feed")).toBe("[Feed]");
    expect(plural("explore.results", 3)).toBe("[3 hits]");
    expect(t("tabs.explore")).toBe("Explore");
  });

  it("warns once per missing key in development", () => {
    const { t } = createTranslator("xx", registry);
    t("tabs.explore");
    t("tabs.explore");
    t("tabs.pools");

    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      '[i18n] Missing message "tabs.explore" for locale "xx"; using "en".'
    );
  });

  it("does not warn in production builds", () => {
    __DEV__ = false;
    createTranslator("xx", registry).t("tabs.explore");
    expect(warn).not.toHaveBeenCalled();
  });

  it("shows the key itself, with a warning, when no catalog has it", () => {
    const { t } = createTranslator("en");
    expect(t("does.not.exist" as MessageKey)).toBe("does.not.exist");
    expect(warn).toHaveBeenCalledWith(
      '[i18n] Missing message "does.not.exist" for locale "en"; showing the key.'
    );
  });

  it("uses the default locale for an unknown one", () => {
    expect(createTranslator("zz").locale).toBe(DEFAULT_LOCALE);
  });
});

describe("matchLocale", () => {
  it("prefers an exact tag, then the language, then the default", () => {
    const withRegion = { en, xx, "xx-YY": xx };
    expect(matchLocale(["xx-YY"], withRegion)).toBe("xx-YY");
    expect(matchLocale(["xx_ZZ"], withRegion)).toBe("xx");
    expect(matchLocale(["fr-FR", "xx"], withRegion)).toBe("xx");
    expect(matchLocale(["fr-FR"], withRegion)).toBe("en");
    expect(matchLocale([], withRegion)).toBe("en");
  });
});

describe("shipped catalogs", () => {
  const english = keysOf(en);

  it.each(Object.entries(catalogs))(
    "%s has only English keys, with the same placeholders",
    (_, catalog) => {
      for (const key of keysOf(catalog)) {
        expect(english).toContain(key);
        expect(placeholders(valueAt(catalog, key) as string)).toEqual(
          placeholders(valueAt(en, key) as string)
        );
      }
    }
  );

  it("names every language in itself", () => {
    for (const catalog of Object.values(catalogs)) {
      expect(catalog.meta.languageName).toEqual(expect.any(String));
    }
  });
});
