import { redirectSystemPath } from "../../app/+native-intent";
import {
  isValidDeepLink,
  LINK_NOT_FOUND_PATH,
  parseDeepLink,
  parseRoutePath,
  resolveIncomingLink,
} from "../deepLinks";

const ADDRESS = "GCKFBEIYTKP6RCZNVPH73XL7XFWTEOAO4MKONX7HOILHDVBMW5EVPOPZ";

describe("parseDeepLink", () => {
  it("parses a valid linkora post link", () => {
    expect(parseDeepLink("linkora://post/abc-123")).toEqual({
      type: "post",
      path: "/post/abc-123",
    });
  });

  it("parses a valid universal link", () => {
    expect(parseDeepLink("https://linkora.social/pool/creator-fund")).toEqual({
      type: "pool",
      path: "/pools/creator-fund",
    });
  });

  it("parses profile and dm links for a Stellar address", () => {
    expect(parseDeepLink(`linkora://profile/${ADDRESS}`)).toEqual({
      type: "profile",
      path: `/profile/${ADDRESS}`,
    });
    expect(parseDeepLink(`linkora://dm/${ADDRESS}`)).toEqual({
      type: "dm",
      path: `/dm/${ADDRESS}`,
    });
  });

  // #1555 — each rejected form gets its own case: a traversal, a query string,
  // a fragment, an encoded separator and a non-whitelisted resource.
  it("rejects a traversal payload (#1555)", () => {
    expect(parseDeepLink("linkora://post/../../settings")).toBeNull();
    expect(parseDeepLink("linkora://post/..")).toBeNull();
    expect(isValidDeepLink("linkora://post/../../settings")).toBe(false);
  });

  it("rejects an identifier carrying a query string (#1555)", () => {
    expect(parseDeepLink("linkora://post/x?a=b")).toBeNull();
    expect(parseDeepLink("https://linkora.social/post/x?a=b")).toBeNull();
  });

  it("rejects an identifier carrying a fragment (#1555)", () => {
    expect(parseDeepLink("linkora://post/x#section")).toBeNull();
  });

  it("rejects an encoded path separator smuggled into the identifier (#1555)", () => {
    expect(parseDeepLink("linkora://post/x%2F..%2Fsettings")).toBeNull();
    expect(parseDeepLink("linkora://post/x%3Fa=b")).toBeNull();
  });

  it("rejects unknown resources and malformed URLs", () => {
    expect(parseDeepLink("linkora://settings/general")).toBeNull();
    expect(parseDeepLink("linkora://post")).toBeNull();
    expect(parseDeepLink("linkora://post/a/b")).toBeNull();
    expect(parseDeepLink("https://evil.example.com/post/abc")).toBeNull();
    expect(parseDeepLink("javascript:alert(1)")).toBeNull();
  });

  it("rejects a profile identifier that is not a Stellar address", () => {
    expect(parseDeepLink("linkora://profile/../../settings")).toBeNull();
    expect(parseDeepLink("linkora://profile/not-an-address")).toBeNull();
  });
});

describe("parseRoutePath (#1555)", () => {
  it("validates a bare in-app path through the same rules as a deep link", () => {
    expect(parseRoutePath("/post/abc-123")).toEqual({ type: "post", path: "/post/abc-123" });
    expect(parseRoutePath(`/pools/${"creator-fund"}`)).toEqual({
      type: "pool",
      path: "/pools/creator-fund",
    });
    expect(parseRoutePath(`/profile/${ADDRESS}`)).toEqual({
      type: "profile",
      path: `/profile/${ADDRESS}`,
    });
  });

  it("rejects a bare path that would not survive parseDeepLink", () => {
    expect(parseRoutePath("/post/../../settings")).toBeNull();
    expect(parseRoutePath("/post/x?a=b")).toBeNull();
    expect(parseRoutePath("/settings/general")).toBeNull();
    expect(parseRoutePath("post/abc-123")).toBeNull();
  });

  it("routes identically for the cold-start and warm forms of the same target", () => {
    const warm = parseDeepLink("linkora://post/abc-123");
    const cold = parseRoutePath("/post/abc-123");
    expect(cold).toEqual(warm);
  });
});

describe("profile handles (#2066)", () => {
  it("keeps an @ in the path so the screen knows to look the handle up", () => {
    expect(parseDeepLink("linkora://profile/alice_01")).toEqual({
      type: "profile",
      path: "/profile/@alice_01",
    });
    expect(parseDeepLink("https://linkora.social/profile/@alice")?.path).toBe("/profile/@alice");
    expect(parseDeepLink("https://linkora.social/profile/%40alice")?.path).toBe("/profile/@alice");
  });

  it("does not open a static profile screen for a user with that name", () => {
    expect(parseDeepLink("linkora://profile/edit")?.path).toBe("/profile/@edit");
  });

  it("rejects names the contract could never have registered", () => {
    for (const name of ["al", "1alice", "al.ice", "al-ice", "a".repeat(33), "@@alice"]) {
      expect(parseDeepLink(`linkora://profile/${name}`)).toBeNull();
    }
  });

  it("does not accept a handle where an address is required", () => {
    expect(parseDeepLink("linkora://dm/alice")).toBeNull();
  });
});

describe("resolveIncomingLink (#2066)", () => {
  it("opens content links on their screens, cold or warm", () => {
    for (const initial of [true, false]) {
      expect(redirectSystemPath({ path: "linkora://post/42", initial })).toBe("/post/42");
      expect(redirectSystemPath({ path: `linkora://profile/${ADDRESS}`, initial })).toBe(
        `/profile/${ADDRESS}`
      );
      expect(redirectSystemPath({ path: "https://linkora.social/pool/7", initial })).toBe(
        "/pools/7"
      );
    }
  });

  it("opens the web app's own post URL", () => {
    expect(resolveIncomingLink("https://linkora.social/posts/42")).toBe("/post/42");
  });

  it("sends a malformed content link to the fallback screen", () => {
    for (const url of [
      "linkora://post/../../settings",
      "linkora://post/42?a=b",
      "linkora://post/42/likes",
      "linkora://profile/not-an-address",
      "https://www.linkora.social/dm/alice",
    ]) {
      expect(resolveIncomingLink(url)).toBe(LINK_NOT_FOUND_PATH);
    }
  });

  it("leaves app screens and development URLs to the router", () => {
    for (const url of [
      "linkora://",
      "linkora://feed",
      "linkora://profile",
      "linkora://dm",
      "exp://192.168.0.2:8081/--/feed",
      "exp+linkora-mobile://expo-development-client/?url=http%3A%2F%2F192.168.0.2%3A8081",
    ]) {
      expect(resolveIncomingLink(url)).toBe(url);
    }
  });
});
