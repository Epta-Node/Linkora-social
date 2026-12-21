"use client";

/**
 * Share links (#2057).
 *
 * One place builds the absolute URL for a post or a profile and copies it,
 * so the post cards and the profile header cannot drift apart.
 *
 * Post links use `/post/<id>`: that is the form the mobile app opens as a
 * universal link (apps/mobile/utils/deepLinks.ts, and
 * public/.well-known/apple-app-site-association). In the browser, next.config.mjs
 * redirects `/post/<id>` to the post page at `/posts/<id>`.
 */

import { toast } from "@/lib/toast";

/** How long the "Link copied" toast stays up, in ms. */
export const SHARE_TOAST_DURATION_MS = 3000;

/** The site origin, without a trailing slash. */
export function getBaseUrl(customBaseUrl?: string): string {
  if (customBaseUrl) return customBaseUrl.replace(/\/+$/, "");
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
}

/** Absolute share URL of a post. */
export function getPostUrl(postId: string | number, baseUrl?: string): string {
  return `${getBaseUrl(baseUrl)}/post/${encodeURIComponent(String(postId))}`;
}

/** Absolute share URL of a profile. */
export function getProfileUrl(address: string, baseUrl?: string): string {
  return `${getBaseUrl(baseUrl)}/profile/${encodeURIComponent(address)}`;
}

/** How a copy went: through the async clipboard API, the legacy fallback, or not at all. */
export type CopyResult = "clipboard" | "fallback" | "failed";

/**
 * Copies text with the async clipboard API. Where that API is missing (an
 * insecure origin, an older browser, a webview) or refuses, falls back to a
 * hidden textarea and `document.execCommand("copy")`.
 */
export async function copyText(text: string): Promise<CopyResult> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return "clipboard";
    } catch {
      // Permission denied or not focused: try the fallback below.
    }
  }

  if (typeof document === "undefined" || !document.body) return "failed";

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === "function" && document.execCommand("copy")
      ? "fallback"
      : "failed";
  } catch {
    return "failed";
  } finally {
    document.body.removeChild(textarea);
    previouslyFocused?.focus();
  }
}

/**
 * Copies a share link and confirms it with a toast that dismisses itself.
 * When nothing could copy, the toast shows the link as text instead, so the
 * user can still select it by hand.
 */
export async function copyLinkWithToast(url: string, what = "Link"): Promise<boolean> {
  const result = await copyText(url);
  if (result === "failed") {
    toast.info({
      title: `Copy this ${what.toLowerCase()} manually`,
      description: url,
      duration: SHARE_TOAST_DURATION_MS * 3,
    });
    return false;
  }
  toast.success({ title: `${what} copied`, description: url, duration: SHARE_TOAST_DURATION_MS });
  return true;
}
