/**
 * #2076 — screens render from the message catalogs, and a new locale needs
 * only a catalog entry: the screens below are the real, unmodified screens.
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

// A registry with a second, partly translated locale, standing in for a new
// catalog added to i18n/locales/index.ts.
jest.mock("../locales", () => {
  const { en } = jest.requireActual("../locales/en");
  const xx = {
    meta: { languageName: "Pseudo" },
    common: { cancel: "[Cancel]" },
    miniApps: {
      emptyTitle: "[No Mini Apps]",
      emptyAction: "[Browse]",
    },
    settings: { language: "[Language]" },
  };
  return { catalogs: { en, xx }, DEFAULT_LOCALE: "en", LOCALES: ["en", "xx"] };
});

jest.mock("../../mini-apps/store", () => ({
  useInstalledApps: () => ({ apps: [], uninstall: jest.fn() }),
}));

import { I18nProvider, LOCALE_STORAGE_KEY, useI18n } from "../I18nProvider";
import { resetMissingKeyWarnings } from "../translate";
import type { Locale } from "../locales";
import MiniAppsScreen from "../../app/(tabs)/mini-apps";

const XX = "xx" as Locale;

function LocaleSwitcher() {
  const { locale, locales, setLocale, t } = useI18n();
  return (
    <>
      <MiniAppsScreen />
      {locales.map((entry) => (
        <Switch
          key={entry.locale}
          label={entry.name}
          onPress={() => void setLocale(entry.locale)}
        />
      ))}
      <Label text={`${locale}:${t("tabs.feed")}`} />
    </>
  );
}

function Switch({ label, onPress }: { label: string; onPress: () => void }) {
  const { Pressable, Text } = jest.requireActual("react-native");
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`switch-${label}`} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
}

function Label({ text }: { text: string }) {
  const { Text } = jest.requireActual("react-native");
  return <Text testID="active-locale">{text}</Text>;
}

describe("I18nProvider", () => {
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    resetMissingKeyWarnings();
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await AsyncStorage.clear();
  });

  afterEach(() => warn.mockRestore());

  it("renders a screen in English from the catalog", () => {
    render(
      <I18nProvider initialLocale="en">
        <MiniAppsScreen />
      </I18nProvider>
    );

    expect(screen.getByText("No Mini Apps")).toBeTruthy();
    expect(
      screen.getByText("Discover and install mini apps to enhance your Linkora experience.")
    ).toBeTruthy();
    expect(screen.getByText("Browse Discovery")).toBeTruthy();
  });

  it("renders the same screen in a newly registered locale, falling back per key", () => {
    render(
      <I18nProvider initialLocale={XX}>
        <MiniAppsScreen />
      </I18nProvider>
    );

    expect(screen.getByText("[No Mini Apps]")).toBeTruthy();
    expect(screen.getByText("[Browse]")).toBeTruthy();
    // Not translated yet: English, and a development warning.
    expect(
      screen.getByText("Discover and install mini apps to enhance your Linkora experience.")
    ).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(
      '[i18n] Missing message "miniApps.emptyDescription" for locale "xx"; using "en".'
    );
  });

  it("switches language at runtime and remembers the choice", async () => {
    render(
      <I18nProvider>
        <LocaleSwitcher />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText("switch-Pseudo"));
    });

    expect(screen.getByText("[No Mini Apps]")).toBeTruthy();
    expect(await AsyncStorage.getItem(LOCALE_STORAGE_KEY)).toBe("xx");
  });

  it("restores a saved language on launch", async () => {
    await AsyncStorage.setItem(LOCALE_STORAGE_KEY, "xx");

    render(
      <I18nProvider>
        <LocaleSwitcher />
      </I18nProvider>
    );

    await waitFor(() => expect(screen.getByText("[No Mini Apps]")).toBeTruthy());
  });

  it("ignores a saved language that is no longer shipped", async () => {
    await AsyncStorage.setItem(LOCALE_STORAGE_KEY, "gone");

    render(
      <I18nProvider>
        <LocaleSwitcher />
      </I18nProvider>
    );

    await waitFor(() => expect(screen.getByTestId("active-locale")).toBeTruthy());
    expect(screen.getByText("No Mini Apps")).toBeTruthy();
  });
});
