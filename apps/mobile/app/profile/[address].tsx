import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from "react-native";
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

type ProfileParams = {
  address: string;
};

export default function ProfileDetailScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { address } = useLocalSearchParams<ProfileParams>();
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
    retry: retryPosts,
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
        <ActivityIndicator
          size="large"
          color={theme.colors.brand.primary}
          accessibilityLabel="Loading profile"
        />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centered}>
        <ErrorState
          message={error}
          onRetry={refresh}
          retryAccessibilityLabel="Retry loading profile"
          testID="profile-error"
        />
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
              onRetry={retryPosts}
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
            <ErrorState
              variant="inline"
              message={postsError}
              onRetry={retryPosts}
              retryAccessibilityLabel="Try loading posts again"
              testID="profile-posts-error"
            />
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
    list: {
      paddingBottom: 48,
      backgroundColor: theme.colors.surface.background,
    },
  });
}
