import type { en } from "./locales/en";

/** Same tree as the English catalog, with every leaf widened to `string`. */
export type MessageTree<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : MessageTree<T[K]>;
};

/** Shape every locale's catalog has. */
export type Messages = MessageTree<typeof en>;

/**
 * A locale's catalog. Keys may be missing while a translation is in progress:
 * they fall back to English, with a warning in development.
 */
export type Catalog = DeepPartial<Messages> & { readonly meta: { readonly languageName: string } };

type DeepPartial<T> = {
  readonly [K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]>;
};

/** Dotted paths to every string in a tree, e.g. `"feed.emptyTitle"`. */
type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** Every key `t()` accepts. A typo is a type error. */
export type MessageKey = Leaves<Messages>;

/** Keys with a `one` and an `other` form, for `plural()`. */
export type PluralKey = {
  [K in MessageKey]: K extends `${infer Base}.other`
    ? `${Base}.one` extends MessageKey
      ? Base
      : never
    : never;
}[MessageKey];

/** Values for `{placeholders}`. */
export type MessageParams = Readonly<Record<string, string | number>>;

export interface Translator {
  /** Language tag the messages come from, e.g. `"en"`. */
  readonly locale: string;
  /** The message for `key`, with `{placeholders}` filled from `params`. */
  t(key: MessageKey, params?: MessageParams): string;
  /** The `one` or `other` form of `key` for `count`; `{count}` is filled in. */
  plural(key: PluralKey, count: number, params?: MessageParams): string;
}
