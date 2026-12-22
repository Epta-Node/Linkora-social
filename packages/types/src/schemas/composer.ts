import { z } from "zod";

/**
 * Shared composer validation (issue #2059).
 *
 * The Soroban contract enforces post length with Rust `String::len()`, i.e.
 * the UTF-8 byte count, and exposes the configured limit through
 * `get_max_post_content_len()` (`LinkoraClient#getMaxPostContentLen()` in the
 * SDK). Composers must therefore validate post bodies in UTF-8 bytes, never in
 * JS `string.length` (UTF-16 code units), which undercounts multi-byte text.
 *
 * This module is the single source of truth for those rules so the web and
 * mobile composers cannot drift apart again.
 */

/**
 * Fallback post-body limit in UTF-8 bytes, used until (or when)
 * `getMaxPostContentLen()` is available.
 */
export const POST_CONTENT_FALLBACK_MAX_BYTES = 280;

/** Maximum number of image attachments a post may carry. */
export const POST_MAX_IMAGES = 4;

/**
 * UTF-8 byte length of a string.
 *
 * Mirrors the SDK's `utf8Bytes()` helper without taking a dependency on it,
 * and works in environments without a global `TextEncoder` (older React
 * Native / Hermes runtimes) by falling back to code-point arithmetic.
 */
export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value).length;
  }

  let bytes = 0;
  for (const ch of value) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint <= 0x7f) bytes += 1;
    else if (codePoint <= 0x7ff) bytes += 2;
    else if (codePoint <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/** Schema-rule message for an empty post body. */
export const POST_CONTENT_EMPTY_MESSAGE = "Post content cannot be empty.";

/** Schema-rule message template for an over-length post body. */
export function postContentTooLongMessage(maxBytes: number, actualBytes: number): string {
  return `Post content must be ${maxBytes} bytes or fewer (currently ${actualBytes}).`;
}

/** Schema-rule message for too many image attachments. */
export function postTooManyImagesMessage(maxImages: number): string {
  return `A post can have at most ${maxImages} image attachments.`;
}

/** Schema-rule message for an invalid link attachment. */
export const POST_LINK_INVALID_MESSAGE = "Link must be a valid absolute http(s) URL.";

export interface PostBodySchemaOptions {
  /**
   * Post-body limit in UTF-8 bytes. Pass the value read from
   * `getMaxPostContentLen()` when available; defaults to
   * {@link POST_CONTENT_FALLBACK_MAX_BYTES}.
   */
  maxContentBytes?: number;
  /**
   * Whether the post body itself is required. Composers that allow an
   * image-only post set this to `false` and the empty-content rule is skipped;
   * the byte-length rule still applies whenever content is present.
   */
  requireContent?: boolean;
  /** Maximum number of image attachments (default {@link POST_MAX_IMAGES}). */
  maxImages?: number;
}

/**
 * Validation rules for the post body field alone.
 *
 * Length is measured in UTF-8 bytes so emoji and CJK text are rejected at
 * exactly the same point the contract would reject them.
 */
export function postContentFieldSchema(maxBytes: number = POST_CONTENT_FALLBACK_MAX_BYTES) {
  return z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (!value) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: POST_CONTENT_EMPTY_MESSAGE,
        });
        return;
      }
      const bytes = utf8ByteLength(value);
      if (bytes > maxBytes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: postContentTooLongMessage(maxBytes, bytes),
        });
      }
    });
}

/**
 * Schema for a composer submission payload: post body plus optional link and
 * image attachments. Both web and mobile composers validate against this
 * schema before submission so client-side rules can never diverge from each
 * other or from the contract limits.
 */
export function postBodySchema(options: PostBodySchemaOptions = {}) {
  const {
    maxContentBytes = POST_CONTENT_FALLBACK_MAX_BYTES,
    requireContent = true,
    maxImages = POST_MAX_IMAGES,
  } = options;

  const content = z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (requireContent && !value) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: POST_CONTENT_EMPTY_MESSAGE });
        return;
      }
      const bytes = utf8ByteLength(value);
      if (bytes > maxContentBytes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: postContentTooLongMessage(maxContentBytes, bytes),
        });
      }
    });

  return z.object({
    content,
    linkUrl: z
      .string()
      .trim()
      .refine((value) => value === "" || /^https?:\/\//i.test(value), {
        message: POST_LINK_INVALID_MESSAGE,
      })
      .optional(),
    images: z.array(z.string()).max(maxImages, postTooManyImagesMessage(maxImages)).optional(),
  });
}

export type PostBodyInput = z.input<ReturnType<typeof postBodySchema>>;
export type PostBodyOutput = z.output<ReturnType<typeof postBodySchema>>;

/** Composer fields that can carry a validation error. */
export type PostBodyField = "content" | "linkUrl" | "images";

export interface PostBodyValidationResult {
  valid: boolean;
  /** First schema-rule message per field, ready to render next to the input. */
  fieldErrors: Partial<Record<PostBodyField, string>>;
}

/**
 * Validate a composer submission payload and map every schema issue to the
 * field it belongs to, so callers can surface errors adjacent to inputs.
 */
export function validatePostBody(
  input: PostBodyInput,
  options: PostBodySchemaOptions = {}
): PostBodyValidationResult {
  const parsed = postBodySchema(options).safeParse(input);
  if (parsed.success) {
    return { valid: true, fieldErrors: {} };
  }

  const fieldErrors: Partial<Record<PostBodyField, string>> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as PostBodyField | undefined;
    if (field && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return { valid: false, fieldErrors };
}

export interface PostContentValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validate the post body alone, byte-aware. This is the shared replacement
 * for the per-app inline validators.
 */
export function validatePostContent(
  content: string,
  maxBytes: number = POST_CONTENT_FALLBACK_MAX_BYTES
): PostContentValidationResult {
  const trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, error: POST_CONTENT_EMPTY_MESSAGE };
  }
  const bytes = utf8ByteLength(trimmed);
  if (bytes > maxBytes) {
    return { valid: false, error: postContentTooLongMessage(maxBytes, bytes) };
  }
  return { valid: true };
}
