/**
 * Shared composer schema tests (issue #2059).
 *
 * The schema lives in `@linkora/types` so web, mobile, and the contract
 * constraints cannot drift. These tests pin the rules the composers rely on:
 * UTF-8 byte limits, schema-mapped messages, and per-field error mapping.
 */

import {
  POST_CONTENT_EMPTY_MESSAGE,
  POST_CONTENT_FALLBACK_MAX_BYTES,
  POST_LINK_INVALID_MESSAGE,
  postContentTooLongMessage,
  postContentFieldSchema,
  postBodySchema,
  utf8ByteLength,
  validatePostBody,
  validatePostContent,
} from "@linkora/types";
import { validatePostContent as webValidatePostContent } from "@/lib/validate";

describe("utf8ByteLength", () => {
  it("counts ASCII as one byte per character", () => {
    expect(utf8ByteLength("hello")).toBe(5);
  });

  it("counts multi-byte characters by their UTF-8 size", () => {
    expect(utf8ByteLength("😀")).toBe(4); // 4-byte emoji
    expect(utf8ByteLength("café")).toBe(5); // é is 2 bytes
    expect(utf8ByteLength("中文")).toBe(6); // 3 bytes each
  });
});

describe("shared post-content rules", () => {
  it("rejects empty content with the schema message", () => {
    const result = validatePostContent("   ");
    expect(result.valid).toBe(false);
    expect(result.error).toBe(POST_CONTENT_EMPTY_MESSAGE);
  });

  it("accepts content within the byte budget", () => {
    expect(validatePostContent("hello").valid).toBe(true);
    expect(validatePostContent("a".repeat(POST_CONTENT_FALLBACK_MAX_BYTES)).valid).toBe(true);
  });

  it("blocks over-length posts in UTF-8 bytes, not code units", () => {
    // 100 emoji = 400 UTF-8 bytes but only 100 UTF-16 code units: the old
    // char-based validators let this through and the contract rejected it.
    const emojiPost = "😀".repeat(100);
    expect(validatePostContent(emojiPost).valid).toBe(false);
    expect(validatePostContent(emojiPost).error).toBe(
      postContentTooLongMessage(POST_CONTENT_FALLBACK_MAX_BYTES, 400)
    );
  });

  it("accepts exactly-at-the-limit byte counts and rejects one byte over", () => {
    const max = POST_CONTENT_FALLBACK_MAX_BYTES;
    expect(validatePostContent("a".repeat(max)).valid).toBe(true);
    expect(validatePostContent("a".repeat(max + 1)).valid).toBe(false);
  });

  it("honours a custom on-chain limit read from getMaxPostContentLen()", () => {
    expect(validatePostContent("a".repeat(120), 120).valid).toBe(true);
    expect(validatePostContent("a".repeat(121), 120).valid).toBe(false);
  });

  it("exposes the same rules as a zod field schema", () => {
    expect(postContentFieldSchema(10).safeParse("abcdefghijk").success).toBe(false);
    expect(postContentFieldSchema(10).safeParse("abcdefghij").success).toBe(true);
  });
});

describe("shared post-body schema", () => {
  it("maps issues to per-field errors for adjacent display", () => {
    const result = validatePostBody({
      content: "a".repeat(POST_CONTENT_FALLBACK_MAX_BYTES + 1),
      linkUrl: "not-a-url",
    });
    expect(result.valid).toBe(false);
    expect(result.fieldErrors.content).toBe(
      postContentTooLongMessage(
        POST_CONTENT_FALLBACK_MAX_BYTES,
        POST_CONTENT_FALLBACK_MAX_BYTES + 1
      )
    );
    expect(result.fieldErrors.linkUrl).toBe(POST_LINK_INVALID_MESSAGE);
  });

  it("rejects more image attachments than the schema allows", () => {
    const result = validatePostBody({
      content: "hello",
      images: ["a", "b", "c", "d", "e"],
    });
    expect(result.valid).toBe(false);
    expect(result.fieldErrors.images).toBeDefined();
  });

  it("allows an empty body when content is optional (image-only posts)", () => {
    const result = validatePostBody({ content: "", images: ["a"] }, { requireContent: false });
    expect(result.valid).toBe(true);
  });

  it("still blocks over-length content even when content is optional", () => {
    const result = validatePostBody(
      { content: "a".repeat(POST_CONTENT_FALLBACK_MAX_BYTES + 1) },
      { requireContent: false }
    );
    expect(result.valid).toBe(false);
    expect(result.fieldErrors.content).toBe(
      postContentTooLongMessage(
        POST_CONTENT_FALLBACK_MAX_BYTES,
        POST_CONTENT_FALLBACK_MAX_BYTES + 1
      )
    );
  });

  it("round-trips valid payloads through the schema", () => {
    expect(
      postBodySchema().safeParse({ content: "hello", linkUrl: "https://example.com" }).success
    ).toBe(true);
  });
});

describe("web validate wrapper", () => {
  it("delegates to the shared schema rules", () => {
    expect(webValidatePostContent("hello").valid).toBe(true);
    expect(webValidatePostContent("").error).toBe(POST_CONTENT_EMPTY_MESSAGE);
    expect(webValidatePostContent("😀".repeat(100)).valid).toBe(false);
  });
});
