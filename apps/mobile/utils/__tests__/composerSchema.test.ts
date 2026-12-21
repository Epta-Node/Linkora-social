/**
 * Shared composer schema on mobile (issue #2059).
 *
 * The mobile composer consumes the same `@linkora/types` schema as web, and
 * byte counting must work in JS runtimes without a global TextEncoder (older
 * Hermes builds), so the code-point fallback is exercised explicitly.
 */

import {
  POST_CONTENT_EMPTY_MESSAGE,
  POST_CONTENT_FALLBACK_MAX_BYTES,
  postContentTooLongMessage,
  utf8ByteLength,
  validatePostBody,
  validatePostContent,
} from "@linkora/types";

describe("shared composer schema (mobile)", () => {
  it("counts UTF-8 bytes so emoji-heavy drafts hit the limit like the contract", () => {
    const emojiPost = "😀".repeat(100); // 100 code units, 400 bytes
    expect(utf8ByteLength(emojiPost)).toBe(400);
    const result = validatePostContent(emojiPost);
    expect(result.valid).toBe(false);
    expect(result.error).toBe(postContentTooLongMessage(POST_CONTENT_FALLBACK_MAX_BYTES, 400));
  });

  it("rejects empty bodies with the schema message", () => {
    expect(validatePostContent("  ").error).toBe(POST_CONTENT_EMPTY_MESSAGE);
  });

  it("maps payload issues to fields for inline error display", () => {
    const result = validatePostBody({
      content: "a".repeat(POST_CONTENT_FALLBACK_MAX_BYTES + 1),
      linkUrl: "not-a-url",
    });
    expect(result.valid).toBe(false);
    expect(result.fieldErrors.content).toBeDefined();
    expect(result.fieldErrors.linkUrl).toBeDefined();
  });

  it("falls back to code-point arithmetic when TextEncoder is unavailable", () => {
    const encoder = (global as { TextEncoder?: unknown }).TextEncoder;
    try {
      // Simulate a Hermes runtime without the Web API polyfill.
      (global as { TextEncoder?: unknown }).TextEncoder = undefined;
      expect(utf8ByteLength("café")).toBe(5);
      expect(utf8ByteLength("😀")).toBe(4);
      expect(utf8ByteLength("中文")).toBe(6);
    } finally {
      (global as { TextEncoder?: unknown }).TextEncoder = encoder;
    }
  });
});
