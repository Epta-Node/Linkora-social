import React, { useMemo } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { ErrorState } from "../../components/states/ErrorState";
import { UserListItem } from "../../components/UserListItem";
import { useFollowers, type FollowUser } from "../../hooks/useFollowers";
import { useTheme } from "../../theme/useTheme";

type FollowersParams = {
  address: string;
};

export default function FollowersScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { address } = useLocalSearchParams<FollowersParams>();
  const { users, loading, error, hasMore, loadMore, refresh } = useFollowers(address ?? "");

  const handleUserPress = useMemo(
    () => (user: FollowUser) => {
      router.push(`/profile/${user.address}` as Parameters<typeof router.push>[0]);
    },
    [router]
  );

  if (loading && users.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator
          size="large"
          color={theme.colors.brand.primary}
          accessibilityLabel="Loading followers"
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
          retryAccessibilityLabel="Retry loading followers"
        />
      </View>
    );
  }

  if (users.length === 0) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>No followers</Text>
        <Text style={styles.emptyText}>This user has no followers yet.</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={users}
      keyExtractor={(item) => item.address}
      renderItem={({ item }) => <UserListItem user={item} onPress={handleUserPress} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.5}
      onRefresh={refresh}
      refreshing={loading}
      ListFooterComponent={
        hasMore && loading ? (
          <ActivityIndicator
            size="small"
            color={theme.colors.brand.primary}
            style={styles.footer}
          />
        ) : null
      }
      contentContainerStyle={styles.list}
    />
  );
}

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    list: {
      backgroundColor: theme.colors.surface.background,
    },
    centered: {
      flex: 1,
      backgroundColor: theme.colors.surface.background,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      gap: 12,
    },
    emptyTitle: {
      color: theme.colors.text.primary,
      fontSize: 18,
      fontWeight: "700",
    },
    emptyText: {
      color: theme.colors.text.secondary,
      fontSize: 14,
      textAlign: "center",
    },
    footer: {
      paddingVertical: 16,
    },
  });
}
