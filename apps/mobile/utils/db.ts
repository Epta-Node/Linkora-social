import * as SQLite from "expo-sqlite";
import { Post } from "../components/PostCard";

const db = SQLite.openDatabaseSync("linkora_cache.db");

/** Maximum number of confirmed feed posts retained in SQLite (#1779). */
export const FEED_CACHE_LIMIT = 200;

/** Cached data older than this is presented with a "Last updated" banner (#1779). */
export const FEED_STALE_THRESHOLD_MS = 5 * 60 * 1000;

const FEED_SYNC_STATE_KEY = "feed_last_synced_at";

export type FeedActionKind = "like" | "follow";
export type FeedActionStatus = "pending" | "failed";

/** A local optimistic write that has not been confirmed on-chain yet (#1779). */
export interface FeedAction {
  id: string;
  kind: FeedActionKind;
  actor: string;
  targetId: string;
  value: boolean;
  status: FeedActionStatus;
  createdAt: number;
}

interface FeedActionRow {
  id: string;
  kind: string;
  actor: string;
  target_id: string;
  value: number;
  status: string;
  created_at: number;
}

interface CachedPostRow {
  id: string;
  author: string;
  username: string;
  content: string;
  tip_total: number;
  timestamp: number;
  like_count: number;
  has_liked: number;
  sync_status: string;
}

function rowToPost(row: CachedPostRow): Post {
  return {
    id: row.id,
    author: row.author,
    username: row.username,
    content: row.content,
    tip_total: Number(row.tip_total),
    timestamp: Number(row.timestamp),
    like_count: Number(row.like_count),
    has_liked: row.has_liked === 1,
    sync_status: row.sync_status as "synced" | "pending" | "failed",
  };
}

function rowToFeedAction(row: FeedActionRow): FeedAction {
  return {
    id: row.id,
    kind: row.kind as FeedActionKind,
    actor: row.actor,
    targetId: row.target_id,
    value: row.value === 1,
    status: row.status as FeedActionStatus,
    createdAt: Number(row.created_at),
  };
}

export type DmSyncStatus = "synced" | "pending" | "failed";

export interface DmMessage {
  id: string;
  conversationId: string;
  sender: string;
  recipient: string;
  content: string;
  ciphertextHash: string;
  timestamp: number;
  syncStatus: DmSyncStatus;
  errorMessage: string | null;
}

export interface IncomingDmMessage {
  id: string;
  sender: string;
  recipient: string;
  content: string;
  ciphertextHash: string;
  timestamp: number;
}

export interface DmMergeResult {
  mergedCount: number;
  newestTimestamp: number | null;
}

export interface DmConversationSummary {
  conversationId: string;
  otherAddress: string;
  lastMessage: DmMessage;
  unreadCount: number;
}

interface DmMessageRow {
  id: string;
  conversation_id: string;
  sender: string;
  recipient: string;
  content: string;
  ciphertext_hash: string;
  timestamp: number;
  sync_status: string;
  error_message: string | null;
}

function rowToDmMessage(row: DmMessageRow): DmMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    sender: row.sender,
    recipient: row.recipient,
    content: row.content,
    ciphertextHash: row.ciphertext_hash,
    timestamp: Number(row.timestamp),
    syncStatus: row.sync_status as DmSyncStatus,
    errorMessage: row.error_message,
  };
}

/** The slice of expo-sqlite's async API migrations actually need — kept
 * narrow (rather than the full `SQLite.SQLiteDatabase`) so tests can run
 * migrations against a lightweight fake without implementing the whole
 * class. */
export interface MigratableDb {
  execAsync(sql: string): Promise<unknown>;
  getFirstAsync(sql: string): Promise<unknown>;
  runAsync(sql: string, params: SQLite.SQLiteBindParams): Promise<unknown>;
  withTransactionAsync(fn: () => Promise<void>): Promise<void>;
}

export type Migration = (db: MigratableDb) => Promise<void>;

/**
 * Earliest plausible seconds-since-epoch for a post (2001-09-09). A Stellar
 * ledger sequence is around 5x10^7 — two orders of magnitude below this — so any
 * `timestamp` under it is a unit mix-up rather than a real time (#1543).
 */
export const MIN_PLAUSIBLE_TIMESTAMP = 1_000_000_000;

/**
 * Ordered schema migrations, applied in sequence and tracked via
 * `PRAGMA user_version` (#1560). Migration index `i` takes the database from
 * version `i` to `i + 1` — never edit a shipped migration in place, since a
 * device that already ran it has recorded the new version and won't re-run
 * it; add a new migration to the end of this array instead.
 *
 * `CREATE TABLE IF NOT EXISTS` stays scoped to this first migration only:
 * every later schema change (an added column, a new table, ...) is an
 * explicit migration here, not a rewrite of the initial bootstrap — that's
 * what made the previous single-bootstrap approach a silent no-op for
 * existing installs.
 */
export const MIGRATIONS: Migration[] = [
  // v0 -> v1: initial bootstrap.
  async (db) => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS cached_posts (
        id TEXT PRIMARY KEY,
        author TEXT NOT NULL,
        username TEXT NOT NULL,
        content TEXT NOT NULL,
        tip_total INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        like_count INTEGER NOT NULL,
        has_liked INTEGER DEFAULT 0,
        sync_status TEXT NOT NULL, -- 'synced' | 'pending' | 'failed'
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_posts_timestamp ON cached_posts (timestamp DESC);

      CREATE TABLE IF NOT EXISTS dm_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        sender TEXT NOT NULL,
        recipient TEXT NOT NULL,
        content TEXT NOT NULL,
        ciphertext_hash TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        sync_status TEXT NOT NULL, -- 'synced' | 'pending' | 'failed'
        error_message TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dm_messages_conversation_ts
        ON dm_messages (conversation_id, timestamp ASC);
      CREATE INDEX IF NOT EXISTS idx_dm_messages_conversation_hash
        ON dm_messages (conversation_id, ciphertext_hash);

      CREATE TABLE IF NOT EXISTS dm_sync_state (
        conversation_id TEXT PRIMARY KEY,
        sync_cursor INTEGER NOT NULL DEFAULT 0,
        last_read INTEGER NOT NULL DEFAULT 0
      );
    `);
  },
  // v1 -> v2: repair rows poisoned by the ledger/timestamp unit mix-up (#1543).
  // `created_ledger` (a sequence number, ~5e7) was written into `timestamp`
  // (seconds since epoch, ~1.8e9), which made every post render as ~20000 days
  // old and made evictStaleCache delete the whole cache on the first refresh.
  // `created_at` is the real wall-clock second the row was synced, so it is the
  // only correct recovery available for a row that is already in the wild.
  async (db) => {
    await db.runAsync(`UPDATE cached_posts SET timestamp = created_at WHERE timestamp < ?`, [
      MIN_PLAUSIBLE_TIMESTAMP,
    ]);
  },
  // v2 -> v3: offline-first feed sync metadata and the local optimistic-write
  // outbox (#1779). Keeping the outbox in SQLite means a like/follow tapped
  // while offline survives both a feed refresh and an app restart, and remote
  // post content can be updated without discarding those pending actions.
  async (db) => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS feed_sync_state (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS feed_actions (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        target_id TEXT NOT NULL,
        value INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_feed_actions_pending
        ON feed_actions (kind, status);
    `);
  },
  // v3 -> v4: remember which network a queued post was written on (#2069), so
  // switching networks never publishes it to the other one. Posts queued before
  // this column existed are kept on testnet, where a wrong guess costs nothing.
  async (db) => {
    await db.execAsync(`ALTER TABLE cached_posts ADD COLUMN network TEXT`);
    await db.runAsync(
      `UPDATE cached_posts SET network = 'TESTNET' WHERE sync_status != 'synced'`,
      []
    );
  },
];

/**
 * Runs every migration the database hasn't seen yet, each in its own
 * transaction, advancing `PRAGMA user_version` as it goes. Exported (with
 * `migrations` overridable) so tests can exercise the upgrade path against a
 * fixture pinned at an older version without waiting for a real schema
 * change to be added to {@link MIGRATIONS}.
 */
export async function runMigrations(
  targetDb: MigratableDb = db,
  migrations: Migration[] = MIGRATIONS
): Promise<void> {
  const row = (await targetDb.getFirstAsync("PRAGMA user_version")) as {
    user_version: number;
  } | null;
  const currentVersion = row?.user_version ?? 0;

  for (let version = currentVersion; version < migrations.length; version++) {
    await targetDb.withTransactionAsync(async () => {
      await migrations[version]!(targetDb);
      await targetDb.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

/**
 * Initializes the database schema and indices, upgrading an existing install
 * through any migrations it hasn't run yet.
 */
export async function initDatabase(): Promise<void> {
  await runMigrations(db);
}

/**
 * Wall-clock time (ms since epoch) of the last successful feed sync, or null
 * when the feed has never been synced on this device.
 */
export async function getFeedLastSyncedAt(): Promise<number | null> {
  const row = await db.getFirstAsync<{ value: number | string }>(
    `SELECT value FROM feed_sync_state WHERE key = ?`,
    [FEED_SYNC_STATE_KEY]
  );
  return row ? Number(row.value) : null;
}

/** Records a successful feed sync. Only advances the timestamp forward. */
export async function markFeedSyncedAt(syncedAt: number = Date.now()): Promise<void> {
  await db.runAsync(
    `INSERT INTO feed_sync_state (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)`,
    [FEED_SYNC_STATE_KEY, syncedAt]
  );
}

function feedActionId(kind: FeedActionKind, actor: string, targetId: string): string {
  return `${kind}:${actor}:${targetId}`;
}

/**
 * Stores (or replaces) a pending optimistic like/follow so it survives feed
 * reconciliation and app restarts until the transaction is confirmed.
 */
export async function queueFeedAction(
  kind: FeedActionKind,
  actor: string,
  targetId: string,
  value: boolean
): Promise<string> {
  const id = feedActionId(kind, actor, targetId);
  await db.runAsync(
    `INSERT INTO feed_actions (id, kind, actor, target_id, value, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)
     ON CONFLICT(id) DO UPDATE SET
       value = excluded.value,
       status = 'pending',
       created_at = excluded.created_at`,
    [id, kind, actor, targetId, value ? 1 : 0, Math.floor(Date.now() / 1000)]
  );
  return id;
}

/** Returns a local like/follow override, pending or failed, if one exists. */
export async function getFeedAction(
  kind: FeedActionKind,
  actor: string,
  targetId: string
): Promise<FeedAction | null> {
  const row = await db.getFirstAsync<FeedActionRow>(
    `SELECT * FROM feed_actions WHERE kind = ? AND actor = ? AND target_id = ?`,
    [kind, actor, targetId]
  );
  return row ? rowToFeedAction(row) : null;
}

/** Returns every unresolved optimistic write of a kind. */
export async function getPendingFeedActions(kind: FeedActionKind): Promise<FeedAction[]> {
  const rows = await db.getAllAsync<FeedActionRow>(
    `SELECT * FROM feed_actions WHERE kind = ? AND status = 'pending'`,
    [kind]
  );
  return rows.map(rowToFeedAction);
}

export async function markFeedActionFailed(id: string): Promise<void> {
  await db.runAsync(`UPDATE feed_actions SET status = 'failed' WHERE id = ?`, [id]);
}

export async function clearFeedAction(id: string): Promise<void> {
  await db.runAsync(`DELETE FROM feed_actions WHERE id = ?`, [id]);
}

/**
 * Retrieves paginated posts from the local cache.
 */
export async function getCachedPosts(limit: number, offset: number): Promise<Post[]> {
  const rows = await db.getAllAsync<CachedPostRow>(
    `SELECT * FROM cached_posts ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  return rows.map(rowToPost);
}

/**
 * Retrieves a single cached post by ID.
 */
export async function getCachedPostById(id: string): Promise<Post | null> {
  const row = await db.getFirstAsync<CachedPostRow>(`SELECT * FROM cached_posts WHERE id = ?`, [
    id,
  ]);
  return row ? rowToPost(row) : null;
}

/**
 * Retrieves multiple cached posts by ID in a single query, keyed by ID.
 * IDs with no cached row are simply absent from the returned map.
 */
export async function getCachedPostsByIds(ids: string[]): Promise<Map<string, Post>> {
  const map = new Map<string, Post>();
  if (ids.length === 0) return map;

  const placeholders = ids.map(() => "?").join(",");
  const rows = await db.getAllAsync<CachedPostRow>(
    `SELECT * FROM cached_posts WHERE id IN (${placeholders})`,
    ids
  );
  for (const row of rows) {
    map.set(row.id, rowToPost(row));
  }
  return map;
}

/**
 * Reconciles remote (chain-confirmed) posts with the local cache.
 *
 * Conflict policy (#1779):
 *  - Remote content (body, author, tip total, timestamp) always wins.
 *  - A pending optimistic like for a post keeps the liked state visible until
 *    its transaction is confirmed, even when a refresh reports `has_liked: false`.
 *    The count is adjusted from the remote value, never accumulated per sync,
 *    so repeated refreshes cannot inflate it.
 *  - If a 'pending' or 'failed' optimistic row exists with the SAME author+content
 *    as a confirmed chain post, delete the optimistic row (chain state supersedes it).
 *  - Stale 'synced' rows not present in the remote set are deleted only when
 *    `evictStale` is explicitly requested. Feed pagination passes false so a
 *    single page never erases the rest of the offline cache.
 *
 * Runs a fixed number of SQLite statements regardless of feed size: one
 * multi-row upsert, one multi-condition delete for superseded optimistic
 * rows, and one stale-eviction delete — instead of two `runAsync` calls per
 * post inside the transaction.
 */
export async function reconcilePosts(
  remotePosts: Post[],
  evictStale: boolean = true
): Promise<void> {
  if (remotePosts.length === 0) return;

  const pendingLikes = new Map(
    (await getPendingFeedActions("like")).map((action) => [action.targetId, action])
  );

  await db.withTransactionAsync(async () => {
    const createdAt = Math.floor(Date.now() / 1000);

    // Upsert every confirmed chain post in one multi-row statement — remote
    // content wins on conflict, while an unresolved local like stays visible.
    const insertPlaceholders = remotePosts
      .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?)")
      .join(", ");
    const insertParams = remotePosts.flatMap((post) => {
      const postId = String(post.id);
      const remoteLiked = post.has_liked === true;
      const pendingLike = pendingLikes.get(postId);
      let liked = remoteLiked;
      let likeCount = post.like_count;

      if (pendingLike) {
        if (pendingLike.value && !remoteLiked) {
          liked = true;
          likeCount += 1;
        } else if (!pendingLike.value && remoteLiked) {
          liked = false;
          likeCount = Math.max(0, likeCount - 1);
        } else {
          liked = pendingLike.value;
        }
      }

      return [
        postId,
        post.author,
        post.username || "stellar_user",
        post.content,
        post.tip_total,
        post.timestamp,
        likeCount,
        liked ? 1 : 0,
        createdAt,
      ];
    });
    await db.runAsync(
      `INSERT INTO cached_posts (id, author, username, content, tip_total, timestamp, like_count, has_liked, sync_status, created_at)
       VALUES ${insertPlaceholders}
       ON CONFLICT(id) DO UPDATE SET
         author      = excluded.author,
         username    = excluded.username,
         content     = excluded.content,
         tip_total   = excluded.tip_total,
         timestamp   = excluded.timestamp,
         like_count  = excluded.like_count,
         has_liked   = excluded.has_liked,
         sync_status = 'synced';`,
      insertParams
    );

    // Chain-wins conflict resolution, batched across every post: delete any
    // optimistic (pending/failed) row that matches a confirmed post's
    // author+content but has a different local ID.
    const deleteConditions = remotePosts
      .map(() => "(author = ? AND content = ? AND id != ?)")
      .join(" OR ");
    const deleteParams = remotePosts.flatMap((post) => [
      post.author,
      post.content,
      String(post.id),
    ]);
    await db.runAsync(
      `DELETE FROM cached_posts WHERE sync_status IN ('pending', 'failed') AND (${deleteConditions})`,
      deleteParams
    );

    // Evict stale synced rows that are no longer in the remote set.
    // Only do this on full refresh (evictStale=true), not during pagination.
    if (evictStale && remotePosts.length > 0) {
      const remoteIds = remotePosts.map(() => "?").join(",");
      await db.runAsync(
        `DELETE FROM cached_posts WHERE sync_status = 'synced' AND id NOT IN (${remoteIds})`,
        remotePosts.map((post) => String(post.id))
      );
    }
  });
}

/**
 * Inserts an optimistic/pending post.
 */
export async function addOptimisticPost(
  author: string,
  content: string,
  username: string,
  network: string
): Promise<string> {
  const localId = `opt_${Date.now()}`;
  const timestamp = Math.floor(Date.now() / 1000);
  await db.runAsync(
    `INSERT INTO cached_posts (id, author, username, content, tip_total, timestamp, like_count, has_liked, sync_status, created_at, network)
     VALUES (?, ?, ?, ?, 0, ?, 0, 0, 'pending', ?, ?)`,
    [localId, author, username, content, timestamp, timestamp, network]
  );
  return localId;
}

/**
 * Updates a pending post's sync status to synced and re-keys its ID.
 */
export async function confirmPendingPost(localId: string, realId: string): Promise<void> {
  const exists = await getCachedPostById(realId);
  await db.withTransactionAsync(async () => {
    if (exists) {
      await db.runAsync(`DELETE FROM cached_posts WHERE id = ?`, [localId]);
    } else {
      await db.runAsync(`UPDATE cached_posts SET id = ?, sync_status = 'synced' WHERE id = ?`, [
        realId,
        localId,
      ]);
    }
  });
}

/**
 * Marks a pending post as failed.
 */
export async function markPendingPostFailed(localId: string): Promise<void> {
  await db.runAsync(`UPDATE cached_posts SET sync_status = 'failed' WHERE id = ?`, [localId]);
}

/**
 * Returns the pending or failed posts written on `network`.
 */
export async function getPendingPosts(network: string): Promise<Post[]> {
  const rows = await db.getAllAsync<CachedPostRow>(
    `SELECT * FROM cached_posts WHERE sync_status IN ('pending', 'failed') AND network = ?`,
    [network]
  );
  return rows.map(rowToPost);
}

/**
 * Evicts old posts to keep the cache lightweight.
 *
 * Age-based eviction is skipped when the *newest* synced row is itself older
 * than the cutoff. That state means every cached row looks ancient, which is
 * either a unit bug (a Stellar ledger sequence written into the timestamp
 * column, whose cutoff is `now - 7d` while the values are ~5x10^7) or a device
 * that has genuinely not synced for over a week. Deleting on that signal wipes
 * the entire offline cache on the first refresh, and the user has no way to
 * re-fetch it while offline — so only the row-count cap is applied and the
 * anomaly is reported instead (#1543).
 */
export async function evictStaleCache(
  maxAgeSeconds: number = 86400 * 7,
  maxRows: number = FEED_CACHE_LIMIT
): Promise<void> {
  const cutoff = Math.floor(Date.now() / 1000) - maxAgeSeconds;
  const newestRow = await db.getFirstAsync<{ max_ts: number | string | null }>(
    `SELECT MAX(timestamp) AS max_ts FROM cached_posts WHERE sync_status = 'synced'`
  );
  const maxTimestamp = newestRow?.max_ts ?? null;
  const newestTimestamp = maxTimestamp === null ? null : Number(maxTimestamp);
  const everyRowIsStale =
    newestTimestamp !== null && Number.isFinite(newestTimestamp) && newestTimestamp < cutoff;

  if (everyRowIsStale) {
    console.warn(
      `Cache eviction: newest synced post is older than the cutoff (newest=${newestTimestamp}, cutoff=${cutoff}). ` +
        "Skipping age-based eviction to avoid wiping the offline cache."
    );
  } else {
    await db.runAsync(`DELETE FROM cached_posts WHERE sync_status = 'synced' AND timestamp < ?`, [
      cutoff,
    ]);
  }

  await db.runAsync(
    `DELETE FROM cached_posts
     WHERE sync_status = 'synced'
     AND id NOT IN (
       SELECT id FROM cached_posts
       WHERE sync_status = 'synced'
       ORDER BY timestamp DESC
       LIMIT ?
     )`,
    [maxRows]
  );
}

/**
 * Deletes a cached post by its ID.
 */
export async function deleteCachedPost(id: string): Promise<void> {
  await db.runAsync(`DELETE FROM cached_posts WHERE id = ?`, [id]);
}

/**
 * Clears all cached posts from the database.
 */
export async function clearAllCachedPosts(): Promise<void> {
  await db.runAsync(`DELETE FROM cached_posts`);
}

/**
 * Returns all locally known messages for a conversation, oldest first.
 * Includes outbox entries still 'pending' or 'failed' alongside 'synced' ones
 * so the thread renders optimistic sends immediately.
 */
export async function getDmMessages(conversationId: string): Promise<DmMessage[]> {
  const rows = await db.getAllAsync<DmMessageRow>(
    `SELECT * FROM dm_messages WHERE conversation_id = ? ORDER BY timestamp ASC`,
    [conversationId]
  );
  return rows.map(rowToDmMessage);
}

/**
 * Reconciles relay-confirmed messages into the local thread.
 *
 * Relay-wins policy:
 *  - Every incoming message is upserted as 'synced', keyed by its relay-assigned id.
 *  - A local 'pending'/'failed' outbox row with the SAME ciphertext hash (the same
 *    logical message, composed on this or another device before the relay assigned
 *    it an id) is deleted once its confirmed counterpart lands — this is what
 *    prevents an optimistic send from showing up twice after reconciliation.
 */
export async function mergeDmDeltas(
  conversationId: string,
  incoming: IncomingDmMessage[]
): Promise<DmMergeResult> {
  let newestTimestamp: number | null = null;

  await db.withTransactionAsync(async () => {
    for (const msg of incoming) {
      await db.runAsync(
        `INSERT INTO dm_messages (id, conversation_id, sender, recipient, content, ciphertext_hash, timestamp, sync_status, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'synced', NULL, ?)
         ON CONFLICT(id) DO UPDATE SET
           content         = excluded.content,
           ciphertext_hash = excluded.ciphertext_hash,
           timestamp       = excluded.timestamp,
           sync_status     = 'synced',
           error_message   = NULL;`,
        [
          msg.id,
          conversationId,
          msg.sender,
          msg.recipient,
          msg.content,
          msg.ciphertextHash,
          msg.timestamp,
          Math.floor(Date.now() / 1000),
        ]
      );

      await db.runAsync(
        `DELETE FROM dm_messages
         WHERE conversation_id = ?
           AND sync_status IN ('pending', 'failed')
           AND ciphertext_hash = ?
           AND id != ?`,
        [conversationId, msg.ciphertextHash, msg.id]
      );

      if (newestTimestamp === null || msg.timestamp > newestTimestamp) {
        newestTimestamp = msg.timestamp;
      }
    }
  });

  return { mergedCount: incoming.length, newestTimestamp };
}

/**
 * Inserts a locally composed message awaiting relay confirmation.
 */
export async function addOutboxDmMessage(
  conversationId: string,
  sender: string,
  recipient: string,
  content: string,
  ciphertextHash: string
): Promise<DmMessage> {
  const localId = `dm_local_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const timestamp = Math.floor(Date.now() / 1000);
  await db.runAsync(
    `INSERT INTO dm_messages (id, conversation_id, sender, recipient, content, ciphertext_hash, timestamp, sync_status, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?)`,
    [localId, conversationId, sender, recipient, content, ciphertextHash, timestamp, timestamp]
  );
  return {
    id: localId,
    conversationId,
    sender,
    recipient,
    content,
    ciphertextHash,
    timestamp,
    syncStatus: "pending",
    errorMessage: null,
  };
}

/**
 * Marks an outbox message as rejected by the relay, preserving the reason so
 * the thread UI can surface it instead of leaving it silently pending.
 */
export async function markDmMessageFailed(localId: string, errorMessage: string): Promise<void> {
  await db.runAsync(
    `UPDATE dm_messages SET sync_status = 'failed', error_message = ? WHERE id = ?`,
    [errorMessage, localId]
  );
}

/**
 * Returns the timestamp this device last reconciled up to for a conversation.
 * 0 means the conversation has never been synced.
 */
export async function getDmSyncCursor(conversationId: string): Promise<number> {
  const row = await db.getFirstAsync<{ sync_cursor: number }>(
    `SELECT sync_cursor FROM dm_sync_state WHERE conversation_id = ?`,
    [conversationId]
  );
  return row ? Number(row.sync_cursor) : 0;
}

/**
 * Advances the per-conversation sync cursor. Monotonic: never moves backward,
 * even if called with an older timestamp than what's already stored.
 */
export async function setDmSyncCursor(conversationId: string, cursor: number): Promise<void> {
  await db.runAsync(
    `INSERT INTO dm_sync_state (conversation_id, sync_cursor, last_read)
     VALUES (?, ?, 0)
     ON CONFLICT(conversation_id) DO UPDATE SET
       sync_cursor = MAX(sync_cursor, excluded.sync_cursor);`,
    [conversationId, cursor]
  );
}

/**
 * Returns the timestamp up to which the user has read this conversation.
 */
export async function getDmLastRead(conversationId: string): Promise<number> {
  const row = await db.getFirstAsync<{ last_read: number }>(
    `SELECT last_read FROM dm_sync_state WHERE conversation_id = ?`,
    [conversationId]
  );
  return row ? Number(row.last_read) : 0;
}

/**
 * Advances the read watermark. Monotonic, like the sync cursor.
 *
 * Callers must only pass the timestamp of a message that has actually been
 * reconciled (sync_status = 'synced') from the merged state — advancing it
 * from a pre-reconciliation local snapshot can mark messages that arrived on
 * another device while this one was offline as already read.
 */
export async function setDmLastRead(conversationId: string, timestamp: number): Promise<void> {
  await db.runAsync(
    `INSERT INTO dm_sync_state (conversation_id, sync_cursor, last_read)
     VALUES (?, 0, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET
       last_read = MAX(last_read, excluded.last_read);`,
    [conversationId, timestamp]
  );
}

/** Returns local conversations ordered by activity for the DM inbox. */
export async function getDmConversationSummaries(
  userAddress: string
): Promise<DmConversationSummary[]> {
  const rows = await db.getAllAsync<DmMessageRow>(
    `SELECT m.* FROM dm_messages m
     INNER JOIN (SELECT conversation_id, MAX(timestamp) AS latest FROM dm_messages GROUP BY conversation_id) latest
       ON latest.conversation_id = m.conversation_id AND latest.latest = m.timestamp
     ORDER BY m.timestamp DESC`
  );
  const summaries: DmConversationSummary[] = [];
  for (const row of rows) {
    const lastMessage = rowToDmMessage(row);
    if (summaries.some((item) => item.conversationId === lastMessage.conversationId)) continue;
    const otherAddress =
      lastMessage.sender === userAddress ? lastMessage.recipient : lastMessage.sender;
    const lastRead = await getDmLastRead(lastMessage.conversationId);
    const unreadRow = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM dm_messages WHERE conversation_id = ? AND sender != ? AND timestamp > ?`,
      [lastMessage.conversationId, userAddress, lastRead]
    );
    summaries.push({
      conversationId: lastMessage.conversationId,
      otherAddress,
      lastMessage,
      unreadCount: Number(unreadRow?.count ?? 0),
    });
  }
  return summaries;
}
