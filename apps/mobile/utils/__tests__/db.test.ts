import { createFakeDb as mockCreateFakeDb } from "../../jest.sqlite-fake";

let mockFakeDb: ReturnType<typeof mockCreateFakeDb>;

jest.mock("expo-sqlite", () => ({
  openDatabaseSync: () => {
    // db.ts opens the database once at module load, so capture that single
    // instance for assertions on call counts.
    mockFakeDb = mockCreateFakeDb();
    return mockFakeDb;
  },
}));

import {
  addOutboxDmMessage,
  addOptimisticPost,
  getPendingPosts,
  clearFeedAction,
  evictStaleCache,
  FEED_CACHE_LIMIT,
  getCachedPostById,
  getCachedPostsByIds,
  getDmLastRead,
  getDmMessages,
  getDmSyncCursor,
  getFeedAction,
  getFeedLastSyncedAt,
  getPendingFeedActions,
  markDmMessageFailed,
  markFeedSyncedAt,
  mergeDmDeltas,
  Migration,
  MIGRATIONS,
  queueFeedAction,
  reconcilePosts,
  runMigrations,
  setDmLastRead,
  setDmSyncCursor,
} from "../db";
import { Post } from "../../components/PostCard";

describe("DM delta merge", () => {
  it("upserts a relay-confirmed message exactly once even if merged twice, so reconnect never duplicates it", async () => {
    const conversationId = "delta-dedup";
    const incoming = [
      {
        id: "relay-1",
        sender: "A",
        recipient: "B",
        content: "hello",
        ciphertextHash: "hash-1",
        timestamp: 100,
      },
    ];

    await mergeDmDeltas(conversationId, incoming);
    await mergeDmDeltas(conversationId, incoming); // simulate an overlapping/retried reconciliation pass

    const messages = await getDmMessages(conversationId);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ id: "relay-1", syncStatus: "synced" });
  });

  it("removes the matching pending outbox row once its relay-confirmed counterpart arrives", async () => {
    const conversationId = "delta-outbox-match";
    const outbox = await addOutboxDmMessage(conversationId, "A", "B", "hi there", "shared-hash");

    await mergeDmDeltas(conversationId, [
      {
        id: "relay-2",
        sender: "A",
        recipient: "B",
        content: "hi there",
        ciphertextHash: "shared-hash",
        timestamp: 200,
      },
    ]);

    const messages = await getDmMessages(conversationId);
    expect(messages).toHaveLength(1);
    expect(messages.find((m) => m.id === outbox.id)).toBeUndefined();
    expect(messages.find((m) => m.id === "relay-2")).toMatchObject({ syncStatus: "synced" });
  });

  it("leaves an unrelated failed outbox message alone when a different message is confirmed", async () => {
    const conversationId = "delta-outbox-unrelated";
    await markDmMessageFailed(
      (await addOutboxDmMessage(conversationId, "A", "B", "oops", "hash-a")).id,
      "rejected"
    );

    await mergeDmDeltas(conversationId, [
      {
        id: "relay-3",
        sender: "A",
        recipient: "B",
        content: "other",
        ciphertextHash: "hash-b",
        timestamp: 300,
      },
    ]);

    const messages = await getDmMessages(conversationId);
    expect(messages).toHaveLength(2);
    expect(messages.find((m) => m.ciphertextHash === "hash-a")).toMatchObject({
      syncStatus: "failed",
    });
  });

  it("reports the newest timestamp in the merged batch for advancing the sync cursor", async () => {
    const result = await mergeDmDeltas("delta-newest-ts", [
      { id: "r1", sender: "A", recipient: "B", content: "a", ciphertextHash: "h1", timestamp: 50 },
      { id: "r2", sender: "A", recipient: "B", content: "b", ciphertextHash: "h2", timestamp: 400 },
      { id: "r3", sender: "A", recipient: "B", content: "c", ciphertextHash: "h3", timestamp: 250 },
    ]);
    expect(result.newestTimestamp).toBe(400);
  });
});

describe("DM sync cursor and last-read watermark", () => {
  it("defaults to 0 for a conversation that has never synced", async () => {
    expect(await getDmSyncCursor("never-synced")).toBe(0);
    expect(await getDmLastRead("never-synced")).toBe(0);
  });

  it("is monotonic: a later call with a smaller cursor never moves it backward", async () => {
    await setDmSyncCursor("mono-1", 500);
    await setDmSyncCursor("mono-1", 100);
    expect(await getDmSyncCursor("mono-1")).toBe(500);
  });

  it("advances last_read independently of the sync cursor", async () => {
    await setDmSyncCursor("mono-2", 700);
    await setDmLastRead("mono-2", 300);
    expect(await getDmSyncCursor("mono-2")).toBe(700);
    expect(await getDmLastRead("mono-2")).toBe(300);
  });
});

describe("outbox failure surfacing", () => {
  it("marks a pending outbox message failed with the relay's error, and it stays out of the synced set", async () => {
    const outbox = await addOutboxDmMessage("convo-2", "A", "B", "will fail", "hash-fail");
    await markDmMessageFailed(outbox.id, "400 invalid recipient");

    const messages = await getDmMessages("convo-2");
    const failed = messages.find((m) => m.id === outbox.id);
    expect(failed).toMatchObject({ syncStatus: "failed", errorMessage: "400 invalid recipient" });
  });
});

function makePost(id: string, overrides: Partial<Post> = {}): Post {
  return {
    id,
    author: `author-${id}`,
    username: `user-${id}`,
    content: `content-${id}`,
    tip_total: 0,
    timestamp: 1000,
    like_count: 0,
    has_liked: false,
    ...overrides,
  };
}

describe("reconcilePosts batching", () => {
  it("issues a constant number of SQLite statements no matter how large the feed is", async () => {
    const small = Array.from({ length: 5 }, (_, i) => makePost(`bounded-small-${i}`));
    mockFakeDb.runAsync.mockClear();
    await reconcilePosts(small);
    const smallCallCount = mockFakeDb.runAsync.mock.calls.length;

    const large = Array.from({ length: 50 }, (_, i) => makePost(`bounded-large-${i}`));
    mockFakeDb.runAsync.mockClear();
    await reconcilePosts(large);
    const largeCallCount = mockFakeDb.runAsync.mock.calls.length;

    // A per-post implementation would issue 2 * N statements (100 for the 50-post
    // feed); batching keeps this fixed regardless of feed size.
    expect(largeCallCount).toBe(smallCallCount);
    expect(largeCallCount).toBeLessThanOrEqual(3);
  });

  it("upserts every post in the feed via a single multi-row insert", async () => {
    const posts = Array.from({ length: 10 }, (_, i) => makePost(`upsert-${i}`));
    await reconcilePosts(posts);

    const cached = await getCachedPostsByIds(posts.map((p) => String(p.id)));
    expect(cached.size).toBe(10);
    for (const post of posts) {
      expect(cached.get(String(post.id))).toMatchObject({
        author: post.author,
        content: post.content,
        sync_status: "synced",
      });
    }
  });

  it("removes an optimistic row once its chain-confirmed counterpart lands, batched across the whole feed", async () => {
    const author = "GAUTHOR-BATCH";
    const content = "hello from chain";
    const localId = await addOptimisticPost(author, content, "local_user", "TESTNET");

    await reconcilePosts([
      makePost("chain-confirmed-1", { author, content }),
      makePost("chain-confirmed-2"),
    ]);

    const cached = await getCachedPostsByIds([localId, "chain-confirmed-1", "chain-confirmed-2"]);
    expect(cached.has(localId)).toBe(false);
    expect(cached.get("chain-confirmed-1")).toMatchObject({ sync_status: "synced" });
    expect(cached.get("chain-confirmed-2")).toMatchObject({ sync_status: "synced" });
  });

  it("evicts stale synced rows that fall out of the remote set on the next reconcile pass", async () => {
    await reconcilePosts([makePost("stale-1"), makePost("stale-2")]);
    await reconcilePosts([makePost("stale-2")]);

    const cached = await getCachedPostsByIds(["stale-1", "stale-2"]);
    expect(cached.has("stale-1")).toBe(false);
    expect(cached.has("stale-2")).toBe(true);
  });

  it("does nothing for an empty feed", async () => {
    mockFakeDb.runAsync.mockClear();
    await reconcilePosts([]);
    expect(mockFakeDb.runAsync).not.toHaveBeenCalled();
  });
});

describe("getCachedPostsByIds", () => {
  it("returns an empty map without querying the database when given no ids", async () => {
    mockFakeDb.getAllAsync.mockClear();
    const result = await getCachedPostsByIds([]);
    expect(result.size).toBe(0);
    expect(mockFakeDb.getAllAsync).not.toHaveBeenCalled();
  });

  it("issues a single query for any number of ids and omits ids with no cached row", async () => {
    await reconcilePosts([makePost("batch-lookup-1"), makePost("batch-lookup-2")]);

    mockFakeDb.getAllAsync.mockClear();
    const result = await getCachedPostsByIds(["batch-lookup-1", "batch-lookup-2", "missing-id"]);

    expect(mockFakeDb.getAllAsync).toHaveBeenCalledTimes(1);
    expect(result.size).toBe(2);
    expect(result.has("missing-id")).toBe(false);
    expect(result.get("batch-lookup-1")).toMatchObject({ id: "batch-lookup-1" });
  });
});

describe("queued posts (#2069)", () => {
  it("are only returned for the network they were written on", async () => {
    const localId = await addOptimisticPost("GNET", "draft", "me", "TESTNET");

    expect((await getPendingPosts("MAINNET")).map((post) => post.id)).not.toContain(localId);
    expect((await getPendingPosts("TESTNET")).map((post) => post.id)).toContain(localId);
  });
});

describe("schema migrations (#1560)", () => {
  it("upgrades a fixture at the previous user_version to current, keeping existing rows intact", async () => {
    const fixtureDb = mockCreateFakeDb();

    // Simulate an "existing install": already bootstrapped at v1, with data
    // in place, but never having run any migration added after that.
    await runMigrations(fixtureDb, [MIGRATIONS[0]!]);
    await fixtureDb.runAsync(
      `INSERT INTO cached_posts (id, author, username, content, tip_total, timestamp, like_count, has_liked, sync_status, created_at)
       VALUES (?, ?, ?, ?, 0, ?, 0, 0, 'pending', ?)`,
      ["existing-post", "GAUTHOR", "user", "hello", 1000, 1000]
    );
    expect(fixtureDb.__state.userVersion).toBe(1);

    // A new column ships as migration v1 -> v2. Adding it as a plain second
    // CREATE TABLE IF NOT EXISTS would be a no-op for this fixture; it must
    // be an explicit migration that actually reaches existing rows.
    const addPinnedColumn: Migration = async (targetDb) => {
      await targetDb.execAsync(
        `ALTER TABLE cached_posts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`
      );
    };

    await runMigrations(fixtureDb, [MIGRATIONS[0]!, addPinnedColumn]);

    expect(fixtureDb.__state.userVersion).toBe(2);
    expect(fixtureDb.__state.cachedPosts.get("existing-post")).toMatchObject({
      id: "existing-post",
      content: "hello",
      pinned: 0,
    });
  });

  it("is a no-op when the database is already at the current version", async () => {
    const fixtureDb = mockCreateFakeDb();
    await runMigrations(fixtureDb, [MIGRATIONS[0]!]);

    fixtureDb.execAsync.mockClear();
    await runMigrations(fixtureDb, [MIGRATIONS[0]!]);

    expect(fixtureDb.execAsync).not.toHaveBeenCalled();
  });
});

describe("evictStaleCache (#1543)", () => {
  const NOW = () => Math.floor(Date.now() / 1000);

  it("retains every cached post across a sync followed by ten foregrounds", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `retain-${i}`);
    await reconcilePosts(ids.map((id, i) => makePost(id, { timestamp: NOW() - i * 60 })));

    // useFeed evicts on every replace-sync; feed.tsx evicts on every foreground.
    for (let i = 0; i < 10; i++) {
      await evictStaleCache(86400 * 7, 100);
    }

    const cached = await getCachedPostsByIds(ids);
    for (const id of ids) {
      expect(cached.has(id)).toBe(true);
    }
  });

  it("does not wipe the cache when every row's timestamp is implausibly old", async () => {
    // A Stellar ledger sequence written into the timestamp column: ~5e7 versus a
    // cutoff of `now - 7d`. Age-based eviction would delete the entire offline
    // cache on the first refresh, leaving nothing to serve while offline.
    const ids = ["ledger-poisoned-1", "ledger-poisoned-2", "ledger-poisoned-3"];
    await reconcilePosts(ids.map((id) => makePost(id, { timestamp: 52_000_000 })));

    await evictStaleCache(86400 * 7, 100);

    const cached = await getCachedPostsByIds(ids);
    for (const id of ids) {
      expect(cached.has(id)).toBe(true);
    }
  });

  it("still evicts genuinely stale rows when a plausible newer row exists", async () => {
    await reconcilePosts([
      makePost("stale-old", { timestamp: NOW() - 86400 * 30 }),
      makePost("fresh-row", { timestamp: NOW() }),
    ]);

    await evictStaleCache(86400 * 7, 100);

    const cached = await getCachedPostsByIds(["stale-old", "fresh-row"]);
    expect(cached.has("stale-old")).toBe(false);
    expect(cached.has("fresh-row")).toBe(true);
  });
});

describe("timestamp unit repair migration (#1543)", () => {
  it("restores poisoned timestamps from created_at for an already-installed database", async () => {
    const fixtureDb = mockCreateFakeDb();

    // An install that already ran the v0 -> v1 bootstrap and synced posts with
    // the raw ledger sequence in the timestamp column.
    await runMigrations(fixtureDb, [MIGRATIONS[0]!]);
    await fixtureDb.runAsync(
      `INSERT INTO cached_posts (id, author, username, content, tip_total, timestamp, like_count, has_liked, sync_status, created_at)
       VALUES (?, ?, ?, ?, 0, ?, 0, 0, 'synced', ?)`,
      ["poisoned", "GAUTHOR", "user", "hello", 52_000_000, 1_700_000_000]
    );
    expect(fixtureDb.__state.cachedPosts.get("poisoned")).toMatchObject({ timestamp: 52_000_000 });

    await runMigrations(fixtureDb);

    expect(fixtureDb.__state.userVersion).toBe(MIGRATIONS.length);
    // The ledger sequence is replaced with the real second the row was synced,
    // so the row is neither 20000 days old nor a cache-eviction candidate.
    expect(fixtureDb.__state.cachedPosts.get("poisoned")).toMatchObject({
      timestamp: 1_700_000_000,
    });
  });

  it("leaves a plausible timestamp untouched", async () => {
    const fixtureDb = mockCreateFakeDb();
    await runMigrations(fixtureDb, [MIGRATIONS[0]!]);
    await fixtureDb.runAsync(
      `INSERT INTO cached_posts (id, author, username, content, tip_total, timestamp, like_count, has_liked, sync_status, created_at)
       VALUES (?, ?, ?, ?, 0, ?, 0, 0, 'synced', ?)`,
      ["healthy", "GAUTHOR", "user", "hello", 1_700_000_000, 1_600_000_000]
    );

    await runMigrations(fixtureDb);

    expect(fixtureDb.__state.cachedPosts.get("healthy")).toMatchObject({
      timestamp: 1_700_000_000,
    });
  });
});

describe("offline-first feed conflict resolution (#1779)", () => {
  it("lets remote content win while an unresolved local like stays visible exactly once", async () => {
    const postId = "conflict-like";
    await reconcilePosts(
      [makePost(postId, { content: "remote v1", like_count: 4, has_liked: false })],
      false
    );
    const actionId = await queueFeedAction("like", "GACTOR", postId, true);

    for (const content of ["remote v2", "remote v3"]) {
      await reconcilePosts([makePost(postId, { content, like_count: 4, has_liked: false })], false);
      expect(await getCachedPostById(postId)).toMatchObject({
        content,
        has_liked: true,
        like_count: 5,
      });
    }

    await clearFeedAction(actionId);
    await reconcilePosts(
      [makePost(postId, { content: "remote v4", like_count: 4, has_liked: false })],
      false
    );
    expect(await getCachedPostById(postId)).toMatchObject({
      content: "remote v4",
      has_liked: false,
      like_count: 4,
    });
  });

  it("keeps pending follow writes when post content is reconciled", async () => {
    const actionId = await queueFeedAction("follow", "GACTOR", "GTARGET", true);

    await reconcilePosts([makePost("feed-post", { content: "remote body" })], false);

    expect(await getFeedAction("follow", "GACTOR", "GTARGET")).toMatchObject({
      id: actionId,
      value: true,
      status: "pending",
    });
    expect(await getPendingFeedActions("follow")).toHaveLength(1);
  });

  it("de-duplicates posts by id when a refresh returns overlapping rows", async () => {
    const post = makePost("duplicate-id", { content: "remote body" });
    await reconcilePosts([post, { ...post, like_count: 3 }], false);

    const cached = await getCachedPostsByIds(["duplicate-id"]);
    expect(cached.size).toBe(1);
    expect(cached.get("duplicate-id")).toMatchObject({ content: "remote body" });
  });

  it("retains only the newest FEED_CACHE_LIMIT posts after a successful fetch", async () => {
    const now = Math.floor(Date.now() / 1000);
    const ids = Array.from({ length: FEED_CACHE_LIMIT + 5 }, (_, i) => `cap-${i}`);
    await reconcilePosts(
      ids.map((id, i) => makePost(id, { timestamp: now + i })),
      false
    );

    await evictStaleCache();

    const cached = await getCachedPostsByIds(ids);
    expect(cached.size).toBe(FEED_CACHE_LIMIT);
    expect(cached.has(`cap-${FEED_CACHE_LIMIT + 4}`)).toBe(true);
    expect(cached.has("cap-0")).toBe(false);
  });

  it("stores a monotonic last-successful-sync watermark", async () => {
    expect(await getFeedLastSyncedAt()).toBeNull();

    await markFeedSyncedAt(1_700_000_000);
    await markFeedSyncedAt(1_600_000_000);

    expect(await getFeedLastSyncedAt()).toBe(1_700_000_000);
  });
});
