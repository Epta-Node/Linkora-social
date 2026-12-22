import React, { useCallback, useEffect, useRef } from "react";
import {
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  RefreshControl,
  View,
  Text,
  AppState,
  ViewToken,
} from "react-native";
import { useRouter } from "expo-router";
import { PostCard, Post } from "../../components/PostCard";
import { PostCardSkeleton } from "../../components/skeletons/PostCardSkeleton";
import { EmptyState } from "../../components/states/EmptyState";
import { ErrorState } from "../../components/states/ErrorState";
import { useFeed } from "../../hooks/useFeed";
import { useTheme } from "../../theme/useTheme";
import { useNetwork } from "../../hooks/useNetwork";
import { evictStaleCache, FEED_CACHE_LIMIT, FEED_STALE_THRESHOLD_MS } from "../../utils/db";
import { trackPostViewed } from "../../utils/analytics";
import { createTranslator, DEFAULT_LOCALE, useI18n, type Translator } from "../../i18n";

const SKELETON_COUNT = 4;

function SkeletonList() {
  return (
    <>
      {Array.from({ length: SKELETON_COUNT }).map((_, i) => (
        <PostCardSkeleton key={i} />
      ))}
    </>
  );
}

/** "Last updated X minutes ago" once cached data passes the staleness threshold. */
export function getStaleFeedText(
  lastUpdatedAt: number | null,
  now: number = Date.now(),
  i18n: Pick<Translator, "plural"> = createTranslator(DEFAULT_LOCALE)
): string | null {
  if (lastUpdatedAt === null) return null;
  const ageMs = now - lastUpdatedAt;
  if (ageMs < FEED_STALE_THRESHOLD_MS) return null;
  const minutes = Math.max(1, Math.floor(ageMs / 60_000));
  return i18n.plural("feed.staleUpdated", minutes);
}

export default function FeedScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const network = useNetwork();
  const i18n = useI18n();
  const { t } = i18n;
  const {
    posts,
    loading,
    refreshing,
    loadingMore,
    error,
    loadMoreError,
    refreshError,
    hasMore,
    lastUpdatedAt,
    loadMore,
    refresh,
    dismissRefreshError,
  } = useFeed();
  const viewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const viewed = useRef(new Set<string>());
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const visible = new Set(viewableItems.map((token) => String((token.item as Post).id)));
    visible.forEach((postId) => {
      if (viewed.current.has(postId) || viewTimers.current.has(postId)) return;
      viewTimers.current.set(
        postId,
        setTimeout(() => {
          viewed.current.add(postId);
          viewTimers.current.delete(postId);
          trackPostViewed({ postId, durationMs: 2000 });
        }, 2000)
      );
    });
    viewTimers.current.forEach((timer, postId) => {
      if (!visible.has(postId)) {
        clearTimeout(timer);
        viewTimers.current.delete(postId);
      }
    });
  }).current;

  useEffect(() => () => viewTimers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "active") {
        // Sync new posts from the network.
        refresh();
        // Enforce the 200-post offline cache limit when returning to the app.
        evictStaleCache(86400 * 7, FEED_CACHE_LIMIT).catch((err) =>
          console.warn("Cache eviction failed:", err)
        );
      }
    });
    return () => {
      subscription.remove();
    };
  }, [refresh]);

  // onEndReached can fire repeatedly while the list settles; useFeed ignores
  // calls while a page is in flight or once the end of the feed is reached.
  const handleEndReached = useCallback(() => {
    if (!hasMore || loadingMore || refreshing || loadMoreError) return;
    loadMore();
  }, [hasMore, loadingMore, refreshing, loadMoreError, loadMore]);

  const renderFooter = useCallback(() => {
    if (posts.length === 0) return null;
    if (loadingMore) {
      return (
        <ActivityIndicator
          style={styles.footer}
          color={theme.colors.brand.primary}
          size="small"
          accessibilityLabel={t("feed.loadingMore")}
          testID="feed-loading-more"
        />
      );
    }
    if (loadMoreError) {
      return (
        <View style={styles.end}>
          <Text style={styles.endText}>{loadMoreError}</Text>
          <Pressable
            onPress={loadMore}
            style={styles.retryButton}
            accessibilityRole="button"
            accessibilityLabel={t("feed.retryLoadingMore")}
            testID="feed-load-more-retry"
          >
            <Text style={styles.retryText}>{t("common.tryAgain")}</Text>
          </Pressable>
        </View>
      );
    }
    if (!hasMore) {
      return (
        <View style={styles.end} testID="feed-end">
          <Text style={styles.endText}>{t("feed.caughtUp")}</Text>
        </View>
      );
    }
    return null;
  }, [posts.length, loadingMore, loadMoreError, hasMore, loadMore, theme.colors.brand.primary, t]);

  const staleText = posts.length > 0 ? getStaleFeedText(lastUpdatedAt, Date.now(), i18n) : null;

  return (
    <View style={styles.container}>
      {network.isOffline && (
        <View style={styles.offlineBanner} testID="feed-offline-banner">
          <Text style={styles.offlineText}>{t("feed.offline")}</Text>
          <Pressable
            style={styles.offlineButton}
            onPress={refresh}
            accessibilityRole="button"
            accessibilityLabel={t("feed.refreshFeed")}
          >
            <Text style={styles.offlineButtonText}>{t("common.refresh")}</Text>
          </Pressable>
        </View>
      )}
      {staleText && (
        <View style={styles.staleBanner} testID="feed-stale-banner">
          <Text style={styles.staleText}>{staleText}</Text>
        </View>
      )}
      {refreshError && (
        <View style={styles.refreshErrorBanner} testID="feed-refresh-error-banner">
          <Text style={styles.refreshErrorText}>{refreshError}</Text>
          <Pressable
            onPress={dismissRefreshError}
            style={styles.refreshErrorDismiss}
            accessibilityRole="button"
            accessibilityLabel="Dismiss refresh error"
            testID="feed-refresh-error-dismiss"
          >
            <Text style={styles.refreshErrorDismissText}>✕</Text>
          </Pressable>
        </View>
      )}
      {loading && posts.length === 0 ? (
        <SkeletonList />
      ) : error && posts.length === 0 ? (
        <ErrorState message={t("feed.loadError")} onRetry={refresh} />
      ) : (
        <FlatList<Post>
          style={styles.feedList}
          contentContainerStyle={posts.length === 0 ? styles.emptyContainer : styles.listContent}
          data={posts}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => <PostCard post={item} />}
          ListEmptyComponent={
            <EmptyState
              icon="📭"
              title={t("feed.emptyTitle")}
              subtitle={t("feed.emptySubtitle")}
              actionLabel={t("feed.emptyAction")}
              onAction={() => router.push("/(tabs)/explore" as Parameters<typeof router.push>[0])}
            />
          }
          ListFooterComponent={renderFooter}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          windowSize={11}
          maxToRenderPerBatch={5}
          initialNumToRender={5}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 250 }}
          onViewableItemsChanged={onViewableItemsChanged}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={theme.colors.brand.primary}
              colors={[theme.colors.brand.primary]}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  feedList: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  listContent: {
    paddingVertical: 8,
  },
  emptyContainer: {
    flex: 1,
  },
  center: {
    flex: 1,
    backgroundColor: "#0f172a",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  footer: {
    paddingVertical: 16,
  },
  end: { padding: 20, alignItems: "center", gap: 10 },
  endText: { color: "#94a3b8" },
  retryButton: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#334155",
    justifyContent: "center",
  },
  retryText: { color: "#e2e8f0", fontWeight: "600" },
  offlineBanner: {
    padding: 12,
    backgroundColor: "#EF4444",
    marginHorizontal: 16,
    marginVertical: 8,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  offlineText: {
    color: "white",
    fontSize: 14,
  },
  staleBanner: {
    padding: 10,
    marginHorizontal: 16,
    marginBottom: 4,
    borderRadius: 8,
    backgroundColor: "#1e293b",
    alignItems: "center",
  },
  staleText: {
    color: "#fbbf24",
    fontSize: 13,
  },
  offlineButton: {
    marginLeft: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "white",
    borderRadius: 20,
  },
  offlineButtonText: {
    color: "#EF4444",
    fontSize: 12,
  },
  refreshErrorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 10,
    marginHorizontal: 16,
    marginBottom: 4,
    borderRadius: 8,
    backgroundColor: "#7f1d1d",
  },
  refreshErrorText: {
    flex: 1,
    color: "#fecaca",
    fontSize: 13,
  },
  refreshErrorDismiss: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  refreshErrorDismissText: {
    color: "#fecaca",
    fontSize: 14,
    fontWeight: "600",
  },
});
