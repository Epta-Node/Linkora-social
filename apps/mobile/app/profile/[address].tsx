import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useTheme } from "../../theme/useTheme";
import { useProfile } from "../../hooks/useProfile";
import { useAuthorPosts } from "../../hooks/useAuthorPosts";
import { useWallet } from "../../hooks/useWallet";
import ProfileHeader from "../../components/ProfileHeader";
import { PostCard } from "../../components/PostCard";
import { AnalyticsCard } from "../../components/AnalyticsCard";
import { EmptyState } from "../../components/states/EmptyState";
import { ErrorState } from "../../components/states/ErrorState";
import { LinkNotFound } from "../../components/states/LinkNotFound";
import { useI18n } from "../../i18n";
import { resolveProfileHandle } from "../../utils/profileLookup";

type ProfileParams = {
  address: string;
};

/** `/profile/<address>`, or `/profile/@<handle>` from a deep link (#2066). */
export default function ProfileDetailScreen() {
  const { address } = useLocalSearchParams<ProfileParams>();
  return address?.startsWith("@") ? (
    <ProfileByHandle key={address} handle={address} />
  ) : (
    <ProfileDetail address={address} />
  );
}

/** Looks the handle up, then shows the profile it belongs to. */
function ProfileByHandle({ handle }: { handle: string }) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState<"loading" | "missing" | "failed" | { address: string }>(
    "loading"
  );

  useEffect(() => {
    let active = true;
    setLookup("loading");
    resolveProfileHandle(handle)
      .then((address) => {
        if (active) setLookup(address ? { address } : "missing");
      })
      .catch((err) => {
        console.warn("Failed to resolve profile handle:", err);
        if (active) setLookup("failed");
      });
    return () => {
      active = false;
    };
  }, [handle, attempt]);

  if (lookup === "missing") return <LinkNotFound />;
  if (lookup === "failed") {
    return (
      <View style={styles.container}>
        <ErrorState
          message={t("links.profileLookupFailed")}
          onRetry={() => setAttempt((n) => n + 1)}
          retryLabel={t("common.tryAgain")}
        />
      </View>
    );
  }
  if (lookup === "loading") {
    return (
      <View style={styles.centered} testID="profile-handle-loading">
        <ActivityIndicator size="large" color={theme.colors.brand.primary} />
      </View>
    );
  }
  return <ProfileDetail address={lookup.address} />;
}

function ProfileDetail({ address }: { address: string | undefined }) {
  const router = useRouter();
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { address: me } = useWallet();

  const {
    profile,
    loading,
    refreshing: profileRefreshing,
    error,
    followerCount,
    followingCount,
    isFollowing,
    toggleFollow,
    refresh,
  } = useProfile(address ?? "");

  // #1595 — query the indexer for this author's posts instead of loading the
  // whole feed and filtering it client-side.
  const {
    posts: userPosts,
    error: postsError,
    refresh: refreshPosts,
    loadMore,
  } = useAuthorPosts(address);

  // Pull-to-refresh reloads the profile, follow counts and posts together.
  const [pulling, setPulling] = useState(false);
  const onRefresh = useCallback(async () => {
    setPulling(true);
    try {
      await Promise.all([refresh(), Promise.resolve(refreshPosts())]);
    } finally {
      setPulling(false);
    }
  }, [refresh, refreshPosts]);
  const refreshing = pulling || profileRefreshing;

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.colors.brand.primary} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable
          onPress={refresh}
          style={styles.retryButton}
          accessibilityRole="button"
          accessibilityLabel="Retry loading profile"
        >
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={userPosts}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <PostCard post={item} />}
        ListHeaderComponent={
          profile ? (
            <>
              <ProfileHeader
                profile={profile}
                followerCount={followerCount}
                followingCount={followingCount}
                isFollowing={isFollowing}
                isOwnProfile={me === address}
                onFollowersPress={() =>
                  router.push(
                    `/profile/followers?address=${address}` as Parameters<typeof router.push>[0]
                  )
                }
                onFollowingPress={() =>
                  router.push(
                    `/profile/following?address=${address}` as Parameters<typeof router.push>[0]
                  )
                }
                onEditPress={() => router.push("/settings" as Parameters<typeof router.push>[0])}
                onToggleFollow={toggleFollow}
              />
              <AnalyticsCard creatorAddress={address ?? ""} />
            </>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.brand.primary}
            colors={[theme.colors.brand.primary]}
            accessibilityLabel={refreshing ? "Refreshing profile" : "Pull to refresh profile"}
          />
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        contentContainerStyle={styles.list}
        // A failed author query used to render as "No posts yet", which reads as
        // "this user has not posted" rather than "we could not load them".
        ListEmptyComponent={
          postsError ? (
            <ErrorState
              message={postsError}
              onRetry={refreshPosts}
              retryLabel="Try loading posts again"
            />
          ) : (
            <EmptyState
              icon="📭"
              title="No posts yet"
              subtitle="This user hasn't posted anything."
            />
          )
        }
        // A later page that fails to load must not look like the end of the list.
        ListFooterComponent={
          postsError && userPosts.length > 0 ? (
            <View style={styles.postsErrorRow}>
              <Text style={styles.postsErrorText} accessibilityRole="alert">
                {postsError}
              </Text>
              <Pressable
                onPress={refreshPosts}
                style={styles.retryButton}
                accessibilityRole="button"
                accessibilityLabel="Try loading posts again"
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null
        }
      />
    </View>
  );
}

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.surface.background,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface.background,
    },
    errorText: {
      color: theme.colors.semantic.error,
    },
    retryButton: {
      marginTop: 12,
      backgroundColor: theme.colors.brand.primary,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: theme.radius.full,
    },
    retryText: {
      color: theme.colors.text.onBrand,
      fontWeight: "700",
    },
    list: {
      paddingBottom: 48,
      backgroundColor: theme.colors.surface.background,
    },
    postsErrorRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    postsErrorText: {
      flex: 1,
      color: theme.colors.semantic.error,
      fontSize: 13,
    },
  });
}
