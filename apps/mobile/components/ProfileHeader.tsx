import React, { useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, Image, Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";

import { useTheme } from "../theme/useTheme";

export interface ProfileData {
  address: string;
  username?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
}

interface Props {
  profile: ProfileData;
  /**
   * Numeric follower count. Pass `null` while the count is loading so the
   * header renders a placeholder ("—") until the network request completes.
   */
  followerCount: number | null;
  /**
   * Numeric following count. Pass `null` while the count is loading so the
   * header renders a placeholder ("—") until the network request completes.
   */
  followingCount: number | null;
  isFollowing: boolean;
  isOwnProfile?: boolean;
  onFollowersPress: () => void;
  onFollowingPress: () => void;
  onEditPress: () => void;
  onToggleFollow: () => void;
}

export default function ProfileHeader({
  profile,
  followerCount,
  followingCount,
  isFollowing,
  isOwnProfile,
  onFollowersPress,
  onFollowingPress,
  onEditPress,
  onToggleFollow,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
  }, []);

  const shortAddress = `${profile.address.slice(0, 8)}…${profile.address.slice(-6)}`;

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Animated.View
          style={styles.avatar}
          sharedTransitionTag={reduceMotion ? undefined : `avatar-${profile.address}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {profile.avatarUrl ? (
            <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
          ) : (
            <Text style={styles.avatarText}>
              {(profile.username ?? "").charAt(0).toUpperCase() || "?"}
            </Text>
          )}
        </Animated.View>
        <View style={styles.meta}>
          <Animated.Text
            style={styles.username}
            sharedTransitionTag={reduceMotion ? undefined : `username-${profile.address}`}
          >
            {profile.username ?? shortAddress}
          </Animated.Text>
          <Text style={styles.address}>{shortAddress}</Text>
          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
        </View>
        <View style={styles.actionWrap}>
          {isOwnProfile ? (
            <Pressable
              style={styles.editButton}
              onPress={onEditPress}
              accessibilityRole="button"
              accessibilityLabel="Edit profile"
              testID="profile-edit"
            >
              <Text style={styles.editText}>Edit</Text>
            </Pressable>
          ) : (
            <Pressable
              style={[styles.followButton, isFollowing ? styles.following : null]}
              onPress={onToggleFollow}
              accessibilityRole="button"
              accessibilityLabel={isFollowing ? "Following. Tap to unfollow" : "Follow"}
              accessibilityState={{ selected: isFollowing }}
              testID="profile-toggle-follow"
            >
              <Text style={[styles.followText, isFollowing ? styles.followingText : null]}>
                {isFollowing ? "Following" : "Follow"}
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      <View style={styles.countsRow}>
        <Pressable
          onPress={onFollowersPress}
          accessibilityRole="button"
          accessibilityLabel={
            followerCount === null ? "Followers loading" : `${followerCount} followers`
          }
          style={styles.countItem}
        >
          <Text
            style={styles.countNumber}
            accessibilityLabel={
              followerCount === null ? "Followers loading" : `${followerCount} followers`
            }
            testID="follower-count"
          >
            {followerCount === null ? "—" : followerCount}
          </Text>
          <Text style={styles.countLabel}>Followers</Text>
        </Pressable>
        <Pressable
          onPress={onFollowingPress}
          accessibilityRole="button"
          accessibilityLabel={
            followingCount === null ? "Following loading" : `${followingCount} following`
          }
          style={styles.countItem}
        >
          <Text
            style={styles.countNumber}
            accessibilityLabel={
              followingCount === null ? "Following loading" : `${followingCount} following`
            }
            testID="following-count"
          >
            {followingCount === null ? "—" : followingCount}
          </Text>
          <Text style={styles.countLabel}>Following</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    container: {
      paddingHorizontal: 16,
      paddingVertical: 16,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.surface.border,
      backgroundColor: theme.colors.surface.background,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
    },
    avatar: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: theme.colors.brand.primary,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12,
    },
    avatarText: {
      color: theme.colors.text.onBrand,
      fontSize: 28,
      fontWeight: "800",
    },
    meta: {
      flex: 1,
    },
    username: {
      color: theme.colors.text.primary,
      fontSize: 18,
      fontWeight: "800",
    },
    address: {
      color: theme.colors.text.secondary,
      fontFamily: "monospace",
      marginTop: 2,
    },
    bio: {
      color: theme.colors.text.secondary,
      marginTop: 8,
    },
    actionWrap: {
      marginLeft: 8,
    },
    editButton: {
      backgroundColor: theme.colors.surface.surface1,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: theme.radius.full,
    },
    editText: {
      color: theme.colors.text.primary,
      fontWeight: "700",
    },
    followButton: {
      backgroundColor: theme.colors.brand.primary,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: theme.radius.full,
    },
    following: {
      backgroundColor: theme.colors.surface.surface1,
      borderWidth: 1,
      borderColor: theme.colors.surface.border,
    },
    followText: {
      color: theme.colors.text.onBrand,
      fontWeight: "700",
    },
    followingText: {
      color: theme.colors.text.primary,
    },
    countsRow: {
      flexDirection: "row",
      marginTop: 12,
      gap: 24,
    },
    countItem: {
      alignItems: "center",
    },
    countNumber: {
      color: theme.colors.text.primary,
      fontWeight: "800",
      fontSize: 15,
    },
    countLabel: {
      color: theme.colors.text.secondary,
      fontSize: 12,
      marginTop: 2,
    },
  });
}
