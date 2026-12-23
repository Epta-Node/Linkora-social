/**
 * #2066 — the OS only hands links to the app when these files agree with it,
 * and both platforms fail silently when they do not.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (...path: string[]) =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", ...path), "utf8"));
const WELL_KNOWN = ["..", "web", "public", ".well-known"];

const { expo } = read("app.json");
const webFilter = expo.android.intentFilters[0];

describe("link registration", () => {
  it("registers the linkora scheme", () => {
    expect(expo.scheme).toBe("linkora");
  });

  it("keeps the verified Android filter to https, or verification is skipped", () => {
    expect(webFilter.autoVerify).toBe(true);
    for (const data of webFilter.data) expect(data.scheme).toBe("https");
  });

  it.each(["linkora.social", "www.linkora.social"])("claims post and profile on %s", (host) => {
    expect(expo.ios.associatedDomains).toContain(`applinks:${host}`);
    for (const pathPrefix of ["/post", "/profile"]) {
      expect(webFilter.data).toContainEqual({ scheme: "https", host, pathPrefix });
    }
  });

  it("serves an Apple association file that parses and names this app", () => {
    const [detail] = read(...WELL_KNOWN, "apple-app-site-association").applinks.details;
    expect(detail.appIDs[0]).toMatch(new RegExp(`\\.${expo.ios.bundleIdentifier}$`));
    const paths = detail.components.map((component: Record<string, string>) => component["/"]);
    expect(paths).toEqual(expect.arrayContaining(["/post/*", "/profile/*"]));
  });

  it("serves an Android association file for this package", () => {
    const [statement] = read(...WELL_KNOWN, "assetlinks.json");
    expect(statement.relation).toContain("delegate_permission/common.handle_all_urls");
    expect(statement.target.package_name).toBe(expo.android.package);
  });
});
