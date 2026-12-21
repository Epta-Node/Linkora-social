/**
 * @jest-environment jsdom
 */
import { act } from "@testing-library/react";
import {
  copyLinkWithToast,
  copyText,
  getPostUrl,
  getProfileUrl,
  SHARE_TOAST_DURATION_MS,
} from "../share";
import { resetToasts, toast } from "../toast";

const ADDRESS = "GALICE7X2VQ6Q4ZQKX3T5L7L4Y5JXQ2N6ZCVW2T3D4A5B6C7D8E9F0GH";

describe("share URLs", () => {
  it("builds absolute post and profile URLs from the base", () => {
    expect(getPostUrl("post-123", "https://linkora.social/")).toBe(
      "https://linkora.social/post/post-123"
    );
    expect(getPostUrl(42, "https://linkora.social")).toBe("https://linkora.social/post/42");
    expect(getProfileUrl(ADDRESS, "https://linkora.social")).toBe(
      `https://linkora.social/profile/${ADDRESS}`
    );
  });

  it("defaults to the page origin", () => {
    expect(getPostUrl("abc")).toBe(`${window.location.origin}/post/abc`);
    expect(getProfileUrl(ADDRESS)).toBe(`${window.location.origin}/profile/${ADDRESS}`);
  });

  it("encodes ids so they cannot add path segments", () => {
    expect(getPostUrl("a/b?c", "https://linkora.social")).toBe(
      "https://linkora.social/post/a%2Fb%3Fc"
    );
  });
});

describe("copyText", () => {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "clipboard");

  afterEach(() => {
    if (original) Object.defineProperty(window.navigator, "clipboard", original);
    else delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
    jest.restoreAllMocks();
  });

  function setClipboard(value: unknown) {
    Object.defineProperty(window.navigator, "clipboard", { value, configurable: true });
  }

  it("uses the async clipboard API when present", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    document.execCommand = jest.fn();

    await expect(copyText("https://x/post/1")).resolves.toBe("clipboard");
    expect(writeText).toHaveBeenCalledWith("https://x/post/1");
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it("falls back to execCommand when the clipboard API is unavailable", async () => {
    setClipboard(undefined);
    let copied = "";
    document.execCommand = jest.fn(() => {
      copied = document.querySelector("textarea")?.value ?? "";
      return true;
    });

    await expect(copyText("https://x/post/1")).resolves.toBe("fallback");
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(copied).toBe("https://x/post/1");
    // The helper textarea is removed again.
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back when the clipboard API rejects", async () => {
    setClipboard({ writeText: jest.fn().mockRejectedValue(new Error("denied")) });
    document.execCommand = jest.fn().mockReturnValue(true);

    await expect(copyText("u")).resolves.toBe("fallback");
  });

  it("reports failure when nothing can copy", async () => {
    setClipboard(undefined);
    document.execCommand = jest.fn().mockReturnValue(false);

    await expect(copyText("u")).resolves.toBe("failed");
  });
});

describe("copyLinkWithToast", () => {
  beforeEach(() => {
    resetToasts();
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("confirms with a success toast that auto-dismisses", async () => {
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    const success = jest.spyOn(toast, "success");

    await expect(copyLinkWithToast("https://linkora.social/post/1")).resolves.toBe(true);
    expect(success).toHaveBeenCalledWith({
      title: "Link copied",
      description: "https://linkora.social/post/1",
      duration: SHARE_TOAST_DURATION_MS,
    });
  });

  it("shows the link as text when copying fails", async () => {
    Object.defineProperty(window.navigator, "clipboard", { value: undefined, configurable: true });
    document.execCommand = jest.fn().mockReturnValue(false);
    const info = jest.spyOn(toast, "info");

    await expect(
      copyLinkWithToast("https://linkora.social/profile/G", "Profile link")
    ).resolves.toBe(false);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Copy this profile link manually",
        description: "https://linkora.social/profile/G",
      })
    );
  });
});
