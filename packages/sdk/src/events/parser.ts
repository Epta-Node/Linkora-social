/** Shared typed event parser for all Linkora contracts. */
import { parseContractEvent, eventSource } from "./types.js";
import type { LinkoraEvent, SorobanEvent, EventSource } from "./types.js";

export type { LinkoraEvent, SorobanEvent, EventSource } from "./types.js";

/** Options for {@link parseEvent}. */
export interface EventParserOptions {
  tokenFactoryId?: string;
}

/**
 * Parse a raw Soroban event into a typed {@link LinkoraEvent}.
 *
 * @param raw The raw event from Soroban RPC.
 * @param options Set `tokenFactoryId` to classify token-factory events in `meta.source`.
 * @returns The typed event, or `null` if it is not a recognized Linkora event.
 */
export function parseEvent(
  raw: SorobanEvent,
  options: EventParserOptions = {}
): LinkoraEvent | null {
  return parseContractEvent(raw, options.tokenFactoryId);
}

export { eventSource };
