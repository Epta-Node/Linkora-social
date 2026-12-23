import { useCallback, useEffect, useRef, useState } from "react";
import { Post } from "../components/PostCard";
import {
  initDatabase,
  getCachedPosts,
  getCachedPostsByIds,
  getFeedLastSyncedAt,
} from "../utils/db";
import {
  fetchAndCachePosts,
  fetchPostById,
  getSyncPendingPostsOptions,
  resolvePostWithFallback,
  syncPendingPosts,
} from "../utils/sync";
import { logNetworkError } from "../utils/networkErrors";
import { useNetworkContext } from "../context/NetworkContext";

const PAGE_SIZE = 10;

/** SQLite is keyed by post id, but a network page can overlap the previous one. */
export function dedupePosts(posts: Post[]): Post[] {
  const seen = new Set<string>();
  return posts.filter((post) => {
    const id = String(post.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Puts the posts the cache no longer holds back under a window read from it.
 *
 * SQLite keeps a bounded, recent slice of the feed: it drops posts by age and
 * beyond FEED_CACHE_LIMIT rows. The list on screen can reach further back than
 * that, so re-reading it from the cache alone made older pages disappear as
 * soon as they were fetched (#2065). Only posts older than the window's last
 * row are restored: a newer one that is missing was deleted or replaced.
 */
export function withOlderPosts(cached: Post[], loaded: Post[]): Post[] {
  if (cached.length === 0) return cached;
  const oldestCached = Math.min(...cached.map((post) => post.timestamp));
  const older = loaded.filter(
    (post) =>
      post.timestamp <= oldestCached &&
      post.sync_status !== "pending" &&
      post.sync_status !== "failed"
  );
  return dedupePosts([...cached, ...older]);
}

// Global event system for notifying feed updates (optimistic post creation/confirmations)
type FeedUpdateListener = (deletedPostId?: string) => void;
const feedUpdateListeners = new Set<FeedUpdateListener>();

/** `deletedPostId` names a post to drop even when it is no longer cached. */
export function notifyFeedUpdate(deletedPostId?: string): void {
  feedUpdateListeners.forEach((listener) => listener(deletedPostId));
}

export function subscribeToFeedUpdates(listener: FeedUpdateListener): () => void {
  feedUpdateListeners.add(listener);
  return () => {
    feedUpdateListeners.delete(listener);
  };
}

/**
 * Resolves a post for a detail screen: local cache first, then the indexer.
 *
 * The detail screen used to resolve its content from SQLite alone, so every
 * deep link, share and notification target for a post outside the newest cached
 * page rendered "not found" (#1544).
 */
export function getFeedPostById(postId: string): Promise<Post | null> {
  return resolvePostWithFallback(postId);
}

export const getFeedPost = getFeedPostById;

/**
 * Retry action for a post the screen could not load: forces a fresh indexer
 * fetch, bypassing the cache, and writes the result back.
 */
export function retryPostFetch(postId: string): Promise<Post | null> {
  return fetchPostById(postId);
}

export function markFeedPostDeleted(postId: string | number): void {
  // Mark post deleted in local cache
  import("../utils/db").then(async (db) => {
    await db.deleteCachedPost(String(postId));
    notifyFeedUpdate(String(postId));
  });
}

export interface UseFeedReturn {
  posts: Post[];
  /** True only while the very first page is loading (skeleton state). */
  loading: boolean;
  /** True while a pull-to-refresh reload of the first page is in flight. */
  refreshing: boolean;
  /** True while the next page is being fetched (footer spinner). */
  loadingMore: boolean;
  error: string | null;
  /** Set when fetching the next page failed; the cursor is left untouched. */
  loadMoreError: string | null;
  /**
   * Set when a pull-to-refresh fails while cached posts are already on screen.
   * The prior content is kept visible; this drives a transient error banner so
   * the user knows the refresh did not complete.  Cleared on the next
   * successful refresh or when the user dismisses it.
   */
  refreshError: string | null;
  /** False once the indexer returned its last page — the end of the feed. */
  hasMore: boolean;
  /** Epoch ms of the last successful feed sync, for the staleness banner. */
  lastUpdatedAt: number | null;
  /** True while the visible posts came from SQLite before a sync completed. */
  servedFromCache: boolean;
  loadMore: () => void;
  refresh: () => void;
  /** Dismiss the transient refresh-error banner. */
  dismissRefreshError: () => void;
}

type SyncMode = "initial" | "refresh" | "more";

export function useFeed(): UseFeedReturn {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [servedFromCache, setServedFromCache] = useState(false);

  const { contractId, rpcUrl, network } = useNetworkContext();

  // Local window offset plus the indexer's opaque cursor for the next page.
  const offsetRef = useRef(0);
  const cursorRef = useRef<string | null>(null);
  const loadingRef = useRef(false);
  const postsRef = useRef<Post[]>([]);
  const loadedPostsRef = useRef(0);
  const hasMoreRef = useRef(true);
  // False until a page has come from the indexer: the list is cache only.
  const syncedRef = useRef(false);
  // Always holds the *current* network id, independent of which network a
  // given syncWithNetwork call started under — read after the network
  // round-trip below to detect a switch that happened mid-flight.
  const networkIdRef = useRef(network.id);
  useEffect(() => {
    networkIdRef.current = network.id;
  }, [network.id]);

  const applyPosts = useCallback((next: Post[]) => {
    const unique = dedupePosts(next);
    setPosts(unique);
    postsRef.current = unique;
    loadedPostsRef.current = unique.length;
    offsetRef.current = unique.length;
  }, []);

  const applyHasMore = useCallback((value: boolean) => {
    hasMoreRef.current = value;
    setHasMore(value);
  }, []);

  // Load the first page from the SQLite cache so the feed paints instantly,
  // before the network request is even started (#1779).
  const loadFromCache = useCallback(async () => {
    try {
      await initDatabase();
      const [cached, syncedAt] = await Promise.all([
        getCachedPosts(PAGE_SIZE, 0),
        getFeedLastSyncedAt(),
      ]);
      applyPosts(cached);
      setLastUpdatedAt(syncedAt);
      setServedFromCache(cached.length > 0);
    } catch (err) {
      console.warn("Failed to load posts from SQLite cache:", err);
    }
  }, [applyPosts]);

  // Fetch a page from the indexer and reconcile it into SQLite. The first page
  // replaces the list; later pages are appended to what is already loaded.
  const syncWithNetwork = useCallback(
    async (mode: SyncMode) => {
      if (loadingRef.current) return;
      loadingRef.current = true;
      const replace = mode !== "more";
      if (mode === "refresh") setRefreshing(true);
      if (mode === "more") {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setError(null);
        setRefreshError(null);
        setLoadMoreError(null);
      }
      // Captured once, together with contractId/rpcUrl in this closure — see
      // the dependency array below. Used to drop results from a call that was
      // still in flight when the user switched networks (#1550).
      const startNetworkId = network.id;

      try {
        await initDatabase();

        const offset = replace ? 0 : offsetRef.current;
        const cursor = replace ? null : cursorRef.current;
        const page = cursor
          ? await fetchAndCachePosts(PAGE_SIZE, offset, !replace, cursor)
          : await fetchAndCachePosts(PAGE_SIZE, offset, !replace);

        if (networkIdRef.current !== startNetworkId) return;

        // The indexer uses cursor pagination; a legacy response without cursor
        // metadata is treated as "short page means end of feed" (#1851).
        const nextCursor = page.nextCursor ?? null;
        // A cursor that does not advance would return this same page forever.
        const cursorStuck = cursor !== null && nextCursor === cursor;
        const hasMore =
          !cursorStuck &&
          (typeof page.hasMore === "boolean" ? page.hasMore : page.length >= PAGE_SIZE);

        let next: Post[];
        if (replace) {
          const cached = await getCachedPosts(Math.max(PAGE_SIZE, page.length), 0);
          next = withOlderPosts(cached, page);
        } else if (!syncedRef.current) {
          // The app started offline, so there was no cursor and the indexer
          // answered from the top of the feed: merge by date, do not append.
          const cached = await getCachedPosts(loadedPostsRef.current + page.length, 0);
          next = withOlderPosts(cached, postsRef.current);
        } else {
          // Prefer the cached row: it carries likes that are still confirming.
          const cachedById = await getCachedPostsByIds(page.map((post) => String(post.id)));
          next = [
            ...postsRef.current,
            ...page.map((post) => cachedById.get(String(post.id)) ?? post),
          ];
        }

        if (networkIdRef.current !== startNetworkId) return;

        applyPosts(next);
        applyHasMore(hasMore);
        cursorRef.current = nextCursor;
        syncedRef.current = true;
        setLastUpdatedAt(await getFeedLastSyncedAt());
        setServedFromCache(false);

        // Fire background sync for pending posts (only if wallet kit is available)
        const syncOptions = getSyncPendingPostsOptions(contractId, rpcUrl, network.id);
        if (syncOptions) {
          void syncPendingPosts(syncOptions).then(() => {
            notifyFeedUpdate();
          });
        }
      } catch (err) {
        logNetworkError(err, { operation: `feed.${mode}`, network: network.id });
        if (mode === "more") {
          // Keep the cursor where it was so a retry asks for the same page.
          setLoadMoreError("Could not load more posts.");
        } else {
          if (loadedPostsRef.current === 0) {
            await loadFromCache();
          }
          setLastUpdatedAt(await getFeedLastSyncedAt());
          setServedFromCache(loadedPostsRef.current > 0);
          if (loadedPostsRef.current > 0 && mode === "refresh") {
            // Cached posts are still visible — show a transient banner instead
            // of replacing the feed with an error screen (#2064).
            setRefreshError("Couldn't refresh. Showing cached content.");
          } else {
            setError("Offline mode. Serving cached posts.");
          }
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
        loadingRef.current = false;
      }
    },
    [applyHasMore, applyPosts, loadFromCache, contractId, rpcUrl, network.id]
  );

  // Initial load: paint SQLite first, then sync in the background (#1779).
  useEffect(() => {
    let active = true;
    async function init() {
      await loadFromCache();
      if (!active) return;
      if (loadedPostsRef.current > 0) setLoading(false);
      void syncWithNetwork("initial");
    }
    init();
    return () => {
      active = false;
    };
    // Re-runs whenever syncWithNetwork's identity changes — i.e. whenever
    // contractId/rpcUrl/network.id change (#1550) — so switching networks
    // re-syncs against the new one instead of the closure this effect
    // captured on mount.
  }, [loadFromCache, syncWithNetwork]);

  // Subscribe to feed updates (e.g. from optimistic creation or sync confirmation)
  useEffect(() => {
    return subscribeToFeedUpdates(async (deletedPostId) => {
      const limit = Math.max(PAGE_SIZE, loadedPostsRef.current);
      const cached = await getCachedPosts(limit, 0);
      const loaded = postsRef.current.filter((post) => String(post.id) !== deletedPostId);
      applyPosts(withOlderPosts(cached, loaded));
    });
  }, [applyPosts]);

  const loadMore = useCallback(() => {
    if (!loadingRef.current && hasMoreRef.current && loadedPostsRef.current > 0) {
      void syncWithNetwork("more");
    }
  }, [syncWithNetwork]);

  const refresh = useCallback(() => {
    void syncWithNetwork("refresh");
  }, [syncWithNetwork]);

  const dismissRefreshError = useCallback(() => {
    setRefreshError(null);
  }, []);

  return {
    posts,
    loading,
    refreshing,
    loadingMore,
    error,
    loadMoreError,
    refreshError,
    hasMore,
    lastUpdatedAt,
    servedFromCache,
    loadMore,
    refresh,
    dismissRefreshError,
  };
}
