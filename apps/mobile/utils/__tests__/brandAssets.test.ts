/** #2070 — the app icon and splash screen come from the brand icon. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

import { IMAGES, loadLogo, OUT_DIR, parseLogo, render, SIZE } from "../../scripts/generate-icons";
import { themes } from "../../theme/tokens";

const ROOT = join(__dirname, "..", "..");
const { expo } = JSON.parse(readFileSync(join(ROOT, "app.json"), "utf8"));
const splash = expo.plugins.find(
  (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen"
)[1];

/** Reads back what the generator writes: one IDAT chunk after a 13-byte IHDR. */
function readPng(name: string) {
  const file = readFileSync(join(OUT_DIR, name));
  return {
    width: file.readUInt32BE(16),
    height: file.readUInt32BE(20),
    hasAlpha: file[25] === 6,
    rows: inflateSync(file.subarray(41, 41 + file.readUInt32BE(33))),
  };
}

describe("brand assets", () => {
  it.each(Object.entries(IMAGES))("%s matches the brand icon", (name, options) => {
    const png = readPng(name);
    expect([png.width, png.height]).toEqual([SIZE, SIZE]);
    expect(render(loadLogo(), options).rows.equals(png.rows)).toBe(true);
  });

  it("configures an icon for every platform appearance, from files that exist", () => {
    const { adaptiveIcon } = expo.android;
    for (const image of [
      expo.icon,
      expo.ios.icon.light,
      expo.ios.icon.dark,
      expo.ios.icon.tinted,
      adaptiveIcon.foregroundImage,
      adaptiveIcon.monochromeImage,
      splash.image,
      splash.dark.image,
    ]) {
      expect(existsSync(join(ROOT, image))).toBe(true);
    }
  });

  it("has no transparency in the store icon, which Apple rejects", () => {
    expect(readPng("icon.png").hasAlpha).toBe(false);
  });

  it("opens on the app's own background in light and dark mode", () => {
    expect(expo.userInterfaceStyle).toBe("automatic");
    expect(splash.backgroundColor).toBe(themes.light.colors.surface.background);
    expect(splash.dark.backgroundColor).toBe(themes.dark.colors.surface.background);
  });

  it("refuses a brand icon it cannot draw in full", () => {
    expect(() => parseLogo('<svg viewBox="0 0 48 48"><path d="M0 0"/></svg>')).toThrow("<rect>");
  });
});
