/**
 * Linkora Mini App Host Bridge
 *
 * Exposes a typed SDK surface to mini apps running inside the host.
 * Each namespace is gated by a permission declared in the mini app manifest.
 */

export type MiniAppManifest = {
  permissions: string[];
};

/** Parameters passed by a mini app when calling `tip.send`. */
export type TipSendParams = {
  /** Stellar public key (G...) of the tip recipient. */
  recipient: string;
  /** Positive tip amount in display units (e.g. "5" or 2.5 XLM). */
  amount: string | number;
  /** Optional asset symbol (defaults to "XLM"). */
  asset?: string;
  /** Optional Linkora post ID being tipped. */
  postId?: number | string;
};

/** Validated, normalized tip parameters passed to the host confirmation UI and submit handler. */
export type NormalizedTipSendParams = {
  recipient: string;
  amount: string;
  asset: string;
  postId?: number | string;
};

/** Result returned to a mini app after a confirmed tip transaction is submitted. */
export type TipSendResult = {
  txHash: string;
  recipient: string;
  amount: string;
  asset: string;
};

const STELLAR_ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;
const POSITIVE_DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/;

/**
 * Validate and normalize a `tip.send` payload before surfacing host confirmation.
 * Rejects invalid Stellar addresses, non-positive amounts, or malformed post IDs.
 */
export function validateTipSendParams(payload: unknown): NormalizedTipSendParams {
  if (!payload || typeof payload !== "object") {
    throw new BridgeError("InvalidParams", "tip.send requires an object with recipient and amount");
  }

  const { recipient, amount, asset, postId } = payload as Record<string, unknown>;

  if (typeof recipient !== "string" || !STELLAR_ADDRESS_PATTERN.test(recipient.trim())) {
    throw new BridgeError(
      "InvalidParams",
      "tip.send requires a valid Stellar recipient address (G...)"
    );
  }

  let normalizedAmount: string;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BridgeError("InvalidParams", "tip.send amount must be a positive number");
    }
    normalizedAmount = String(amount);
  } else if (typeof amount === "string") {
    const trimmed = amount.trim();
    if (!POSITIVE_DECIMAL_PATTERN.test(trimmed) || Number(trimmed) <= 0) {
      throw new BridgeError(
        "InvalidParams",
        "tip.send amount must be a positive decimal with up to 7 decimal places"
      );
    }
    normalizedAmount = trimmed;
  } else {
    throw new BridgeError("InvalidParams", "tip.send requires a positive numeric amount");
  }

  if (!POSITIVE_DECIMAL_PATTERN.test(normalizedAmount)) {
    throw new BridgeError("InvalidParams", "tip.send amount must have at most 7 decimal places");
  }

  const normalizedAsset =
    asset === undefined
      ? "XLM"
      : typeof asset === "string" && asset.trim().length > 0
        ? asset.trim().toUpperCase()
        : null;

  if (!normalizedAsset) {
    throw new BridgeError("InvalidParams", "tip.send asset must be a non-empty string");
  }

  let normalizedPostId: number | string | undefined;
  if (postId !== undefined) {
    const asString = typeof postId === "number" ? String(postId) : postId;
    if (typeof asString !== "string" || !/^[1-9]\d*$/.test(asString.trim())) {
      throw new BridgeError("InvalidParams", "tip.send postId must be a positive integer");
    }
    normalizedPostId = typeof postId === "number" ? postId : asString.trim();
  }

  return {
    recipient: recipient.trim(),
    amount: normalizedAmount,
    asset: normalizedAsset,
    ...(normalizedPostId !== undefined ? { postId: normalizedPostId } : {}),
  };
}

/** Thrown when the user rejects a signing or tipping request. */
export class UserRejectedError extends Error {
  readonly code = "USER_REJECTED" as const;
  constructor(message = "User rejected the signing request") {
    super(message);
    this.name = "UserRejectedError";
  }
}

export type BridgeOptions = {
  manifest: MiniAppManifest;

  // --- post ---
  /** Called by the host to present the post confirmation sheet. */
  onPostCreate: (content: string) => Promise<{ confirmed: boolean; content: string }>;
  /** Called after user confirms — submits the post to the contract. */
  submitPost: (content: string) => Promise<{ postId: number }>;

  // --- wallet ---
  /** Returns the currently connected Stellar address. */
  getAddress: () => string;
  /** Called by the host to present the signing confirmation sheet. */
  onSignTransaction: (xdr: string) => Promise<{ confirmed: boolean }>;
  /** Called after user approves — signs and returns the signed XDR. */
  signTransaction: (xdr: string) => Promise<{ signedXdr: string }>;

  // --- tip ---
  /** Called by the host to present the tip confirmation sheet. */
  onTipSend?: (params: NormalizedTipSendParams) => Promise<{ confirmed: boolean }>;
  /** Called after user confirms — submits the tip transaction and returns its tx hash. */
  submitTip?: (params: NormalizedTipSendParams) => Promise<{ txHash: string }>;
};

function requirePermission(manifest: MiniAppManifest, permission: string): void {
  if (!manifest.permissions.includes(permission)) {
    throw new Error(`Mini app does not have the '${permission}' permission`);
  }
}

export function createBridge(options: BridgeOptions) {
  const {
    manifest,
    onPostCreate,
    submitPost,
    getAddress,
    onSignTransaction,
    signTransaction,
    onTipSend,
    submitTip,
  } = options;

  return {
    bridge: {
      /** Reports the bridge version and supported methods. Requires no permission. */
      getVersion(): BridgeVersionInfo {
        const methods = ["post.create", "wallet.getAddress", "wallet.signTransaction"];
        if (onTipSend && submitTip) methods.push("tip.send");
        return describeBridge(methods);
      },
    },

    post: {
      /**
       * Opens a native confirmation sheet pre-filled with `content`.
       * The user may edit the content before confirming.
       * @returns the new post ID on success, or null if the user cancelled.
       */
      async create(content: string): Promise<number | null> {
        requirePermission(manifest, "post.create");

        const { confirmed, content: finalContent } = await onPostCreate(content);
        if (!confirmed) return null;

        const { postId } = await submitPost(finalContent);
        return postId;
      },
    },

    tip: {
      /**
       * Surfaces a native host confirmation sheet showing the recipient and
       * amount, then submits the tip transaction only after explicit approval.
       * @returns the submitted tip transaction hash and normalized parameters.
       * @throws {UserRejectedError} if the user cancels the confirmation sheet.
       */
      async send(params: TipSendParams): Promise<TipSendResult> {
        requirePermission(manifest, "tip.send");

        const normalized = validateTipSendParams(params);
        if (!onTipSend || !submitTip) {
          throw new BridgeError("MethodUnavailable", "Host has not configured tip.send");
        }

        const { confirmed } = await onTipSend(normalized);
        if (!confirmed) {
          throw new UserRejectedError("User cancelled the tip confirmation");
        }

        const { txHash } = await submitTip(normalized);
        return {
          txHash,
          recipient: normalized.recipient,
          amount: normalized.amount,
          asset: normalized.asset,
        };
      },
    },

    wallet: {
      /** Returns the connected Stellar address. Requires no special permission. */
      getAddress(): string {
        return getAddress();
      },

      /**
       * Shows a native confirmation sheet for the given XDR transaction.
       * @returns the signed XDR string on approval.
       * @throws {UserRejectedError} if the user rejects.
       */
      async signTransaction(xdr: string): Promise<string> {
        requirePermission(manifest, "wallet.sign");

        const { confirmed } = await onSignTransaction(xdr);
        if (!confirmed) throw new UserRejectedError();

        const { signedXdr } = await signTransaction(xdr);
        return signedXdr;
      },
    },
  };
}

export type LinkoraSDK = ReturnType<typeof createBridge>;
import { assertPermission, BridgeError, BridgePermission } from "./permissions";
import { getWalletAddress } from "../utils/secureStorage";
import { describeBridge, GET_VERSION_METHOD, type BridgeVersionInfo } from "./version";

type BridgeHandler = (payload?: unknown) => Promise<unknown> | unknown;

// #1554 — property names whose values must never cross the bridge boundary in
// any direction. Matched case-insensitively after stripping `_` and `-`, so
// `authToken`, `auth_token` and `AUTH-TOKEN` are all covered. A mini app
// holding `profile.read` must not be able to walk away with a bearer
// credential; the host's own handlers are re-checked here too so a handler
// that returns a token by accident still cannot leak it.
const SECRET_KEY_PATTERN =
  /^(token|authtoken|accesstoken|refreshtoken|idtoken|sessiontoken|creatortoken|bearer|authorization|apikey|apisecret|secret|password|passphrase|privatekey|seedkey|seedphrase|mnemonic|jwt|cookie)$/;

const INDEXER_URL =
  process.env.EXPO_PUBLIC_INDEXER_URL ??
  process.env.NEXT_PUBLIC_INDEXER_URL ??
  "http://localhost:3001";

async function fetchFollowList(
  kind: "followers" | "following",
  address: string
): Promise<string[]> {
  try {
    const response = await fetch(`${INDEXER_URL}/api/follows/${address}/${kind}?limit=200`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    const list = data[kind];
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BridgeError("MethodUnavailable", `Failed to fetch ${kind}: ${message}`);
  }
}

/** One pool as returned to mini apps by `pools.list`. */
export type PoolStats = {
  poolId: string;
  /**
   * Contract address of the pool's token. Not called `token`, because
   * `redactBridgeSecrets` drops every property with that name.
   */
  asset: string;
  /** Pool balance in the asset's smallest unit, as a decimal string. */
  balance: string;
  /** Wallets that joined the pool, or null when the indexer does not report it. */
  memberCount: number | null;
  adminCount: number;
  threshold: number;
};

export type PoolsListResult = { pools: PoolStats[]; nextCursor: string | null };

const MAX_POOLS_PAGE_SIZE = 50;

function poolsListQuery(payload: unknown): string {
  const { limit = 20, cursor } = (payload ?? {}) as { limit?: unknown; cursor?: unknown };
  if (
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_POOLS_PAGE_SIZE
  ) {
    throw new BridgeError(
      "InvalidParams",
      `pools.list limit must be an integer from 1 to ${MAX_POOLS_PAGE_SIZE}`
    );
  }
  if (cursor != null && typeof cursor !== "string") {
    throw new BridgeError("InvalidParams", "pools.list cursor must be a string");
  }
  return `limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
}

async function fetchPools(payload: unknown): Promise<PoolsListResult> {
  const query = poolsListQuery(payload);
  try {
    const response = await fetch(`${INDEXER_URL}/api/pools?${query}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      pools?: Array<Record<string, unknown>>;
      next_cursor?: string | null;
    };
    return {
      pools: (data.pools ?? []).map((pool) => ({
        poolId: String(pool.pool_id),
        asset: String(pool.token),
        balance: String(pool.balance),
        memberCount: typeof pool.member_count === "number" ? pool.member_count : null,
        adminCount: Array.isArray(pool.admins) ? pool.admins.length : 0,
        threshold: Number(pool.threshold),
      })),
      nextCursor: data.next_cursor ?? null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BridgeError("MethodUnavailable", `Failed to fetch pools: ${message}`);
  }
}

function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key.toLowerCase().replace(/[-_]/g, ""));
}

/**
 * Recursively drops secret-looking properties from a value on its way out of
 * the bridge. Arrays and plain objects are walked; primitives pass through.
 */
export function redactBridgeSecrets<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => redactBridgeSecrets(entry)) as unknown as T;
  }

  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const redacted: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(source)) {
      if (isSecretKey(key)) continue;
      redacted[key] = redactBridgeSecrets(entry);
    }
    return redacted as unknown as T;
  }

  return value;
}

export interface MiniAppBridgeOptions {
  permissions: BridgePermission[];
  // #1552 — required, not optional: a bridge with no approval callback must
  // fail to construct rather than silently auto-approving every privileged
  // call. Callers get the method AND payload so the host can render a
  // confirmation sheet listing exactly what it's approving.
  requestUserApproval: (method: BridgePermission, payload?: unknown) => Promise<boolean> | boolean;
  handlers?: Partial<Record<BridgePermission, BridgeHandler>>;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

const pendingRequests = new Map<string, PendingRequest>();

export function registerPendingRequest(requestId: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
  });
}

export function resolvePendingRequest(requestId: string, result: unknown): void {
  const pending = pendingRequests.get(requestId);
  if (pending) {
    pending.resolve(result);
    pendingRequests.delete(requestId);
  }
}

export function rejectPendingRequest(requestId: string, error: Error): void {
  const pending = pendingRequests.get(requestId);
  if (pending) {
    pending.reject(error);
    pendingRequests.delete(requestId);
  }
}

// #1553 — there is intentionally no default handler for wallet.signTransaction.
// A default that resolved with the unsigned payload it was given let a mini
// app treat an unsigned transaction as signed (and potentially broadcast it,
// or record a payment as complete) whenever the host forgot to register a
// real signing implementation. Failing closed with MethodUnavailable is the
// only safe default on a signing boundary.
const DEFAULT_HANDLERS: Partial<Record<BridgePermission, BridgeHandler>> = {
  "wallet.getAddress": async () => null,
  "wallet.sign": async (payload) => payload,
  "profile.get": async () => {
    const address = await getWalletAddress();
    if (!address) {
      return null;
    }
    // #1554 — the response carries the public address and nothing else. It
    // must never contain a bearer credential: a mini app holding only
    // `profile.read` would otherwise be able to call the indexer as the user
    // and read/write anything the user can. `creatorToken` used to be read
    // from the keychain and returned here, which handed the app's auth token
    // to the least-privileged permission in the model.
    return { address, username: null };
  },
  "profile.update": async (payload) => payload,
  "social.getFollowers": async (payload) => {
    const address = (payload as { address?: unknown } | undefined)?.address;
    if (typeof address !== "string" || !address) {
      throw new BridgeError("MethodUnavailable", "social.getFollowers requires an address");
    }
    return await fetchFollowList("followers", address);
  },
  "social.getFollowing": async (payload) => {
    const address = (payload as { address?: unknown } | undefined)?.address;
    if (typeof address !== "string" || !address) {
      throw new BridgeError("MethodUnavailable", "social.getFollowing requires an address");
    }
    return await fetchFollowList("following", address);
  },
  "pools.list": fetchPools,
};

// #1552 / #2095 — every wallet.* signing/sending call, post.create, and
// tip.send requires a fresh, per-call-site approval. Never cached from install
// time: this set is consulted on every `call()`, and `requestUserApproval` is
// invoked anew each time rather than once and remembered.
const APPROVAL_REQUIRED = new Set<BridgePermission>([
  "wallet.sign",
  "wallet.signTransaction",
  "profile.update",
  "post.create",
  "tip.send",
]);

export function createMiniAppBridge({
  permissions,
  requestUserApproval,
  handlers = {},
}: MiniAppBridgeOptions) {
  // Runtime guard alongside the TS type: a caller that bypasses the type
  // system (plain JS, `as any`, ...) still can't get a bridge that defaults
  // to auto-approving privileged calls (#1552).
  if (typeof requestUserApproval !== "function") {
    throw new Error("createMiniAppBridge requires a requestUserApproval callback");
  }
  const methodHandlers = { ...DEFAULT_HANDLERS, ...handlers };

  return {
    async call(method: string, payload?: unknown) {
      // Answered before the permission check: an app has to be able to find
      // out what the host supports before it relies on anything else.
      if (method === GET_VERSION_METHOD) {
        return describeBridge(
          Object.entries(methodHandlers)
            .filter(([, handler]) => handler)
            .map(([name]) => name)
        );
      }

      // Map profile.get to profile.read for permission checking
      const permMethod = method === "profile.get" ? "profile.read" : method;
      assertPermission(permissions, permMethod);

      const effectivePayload = method === "tip.send" ? validateTipSendParams(payload) : payload;

      if (APPROVAL_REQUIRED.has(method as BridgePermission)) {
        const approved = await requestUserApproval(method as BridgePermission, effectivePayload);
        if (!approved) {
          throw new BridgeError("UserRejected", `User rejected ${method}`);
        }
      }

      const handler = methodHandlers[method as BridgePermission];
      if (!handler) {
        throw new BridgeError("MethodUnavailable", `No handler registered for ${method}`);
      }

      return redactBridgeSecrets(await handler(effectivePayload));
    },
  };
}
