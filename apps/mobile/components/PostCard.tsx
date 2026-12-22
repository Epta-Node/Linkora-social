import React, { useEffect, useMemo, useState, useCallback } from "react";
import {
  GestureResponderEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
  AccessibilityInfo,
} from "react-native";
import {
  PanGestureHandler,
  State,
  type PanGestureHandlerStateChangeEvent,
} from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useRouter } from "expo-router";

import { useLike } from "../hooks/useLike";
import { useTheme } from "../theme/useTheme";
import { useNetwork } from "../hooks/useNetwork";
import { useTip, type TipToken } from "../hooks/useTip";
import { useWallet } from "../hooks/useWallet";
import { impact } from "../utils/haptics";
import { useHapticSettings } from "../hooks/useHapticSettings";
import { PostCardSkeleton as SharedPostCardSkeleton } from "./skeletons/PostCardSkeleton";
import { ErrorState } from "./states/ErrorState";
import { TipModal } from "./TipModal";

export { SharedPostCardSkeleton as PostCardSkeleton };

export interface Post {
  id: number | string;
  author: string;
  username: string;
  content: string;
  tip_total: number;
  timestamp: number;
  like_count: number;
  has_liked?: boolean;
  sync_status?: "synced" | "pending" | "failed";
}

interface FeedPostCardProps {
  post: Post;
  onPress?: () => void;
}

interface LegacyPostCardProps {
  id: number | string;
  author: string;
  content: string;
  timestamp: string | number;
  likes?: number;
  hasLiked?: boolean;
  isLoading?: boolean;
  onPress?: () => void;
}

type PostCardProps = FeedPostCardProps | LegacyPostCardProps;

/**
 * Earliest plausible seconds-since-epoch (2001-09-09). A Stellar ledger sequence
 * is around 5x10^7, so any value below this is a unit mix-up, not a time.
 */
const MIN_PLAUSIBLE_TIMESTAMP = 1_000_000_000;

function formatTimestamp(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0 || ts < MIN_PLAUSIBLE_TIMESTAMP) return "";
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 0) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function normalizePost(props: PostCardProps): { post: Post; timeLabel?: string } {
  if ("post" in props) {
    return { post: props.post };
  }

  return {
    post: {
      id: props.id,
      author: props.author,
      username: props.author,
      content: props.content,
      tip_total: 0,
      timestamp: typeof props.timestamp === "number" ? props.timestamp : 0,
      like_count: props.likes ?? 0,
      has_liked: props.hasLiked ?? false,
    },
    timeLabel: typeof props.timestamp === "string" ? props.timestamp : undefined,
  };
}

/** Quick-tip amounts in XLM. */
const QUICK_TIPS = [0.1, 1, 5];

const QUICK_TIP_TOKEN: TipToken = {
  symbol: "XLM",
  name: "Stellar Lumens",
  address: "XLM",
  decimals: 7,
};

/** Horizontal drag, in points, that opens or closes the tip panel. */
const SWIPE_DISTANCE = 50;
const TIP_PANEL_WIDTH = 300;

export function PostCard(props: PostCardProps) {
  const { theme } = useTheme();
  const router = useRouter();
  const { isOffline } = useNetwork();
  const { post, timeLabel } = normalizePost(props);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
  }, []);
  const onPress =
    props.onPress ?? (() => router.push(`/post/${post.id}` as Parameters<typeof router.push>[0]));
  const { liked, likeCount, pending, like } = useLike({
    postId: post.id,
    initialHasLiked: post.has_liked ?? false,
    initialLikeCount: post.like_count,
  });

  const { hapticsEnabled } = useHapticSettings();
  const styles = useMemo(() => createStyles(theme), [theme]);

  // Quick tip: swiping the card left uncovers the panel.
  const { address, connected } = useWallet();
  const { pending: tipPending, error: tipError, unconfirmed, tip, retry, reset } = useTip();
  const [tipPanelOpen, setTipPanelOpen] = useState(false);
  const [customTipOpen, setCustomTipOpen] = useState(false);
  const [tipAmount, setTipAmount] = useState<number | null>(null);

  const closeTipPanel = useCallback(() => {
    setTipPanelOpen(false);
    setTipAmount(null);
    reset();
  }, [reset]);

  // A tip belongs to the wallet it was started with.
  useEffect(() => {
    closeTipPanel();
  }, [address, connected, closeTipPanel]);

  if ("isLoading" in props && props.isLoading) {
    return <SharedPostCardSkeleton />;
  }

  const handleLikePress = (event: GestureResponderEvent) => {
    if (event && typeof event.stopPropagation === "function") {
      event.stopPropagation();
    }
    if (hapticsEnabled) void impact("light");
    void like();
  };

  const handleSwipe = ({ nativeEvent }: PanGestureHandlerStateChangeEvent) => {
    if (nativeEvent.oldState !== State.ACTIVE || tipPending) return;
    if (nativeEvent.translationX < -SWIPE_DISTANCE) setTipPanelOpen(true);
    else if (nativeEvent.translationX > SWIPE_DISTANCE) closeTipPanel();
  };

  const selectTipAmount = (amount: number) => {
    // Retry repeats the tip that failed, so drop it when the amount changes.
    if (tipError && !unconfirmed) reset();
    setTipAmount(amount);
  };

  const canTip = tipAmount !== null && !tipPending && !isOffline && !unconfirmed;

  const handleConfirmTip = async () => {
    if (!canTip || tipAmount === null) return;
    const sent = await tip({ postId: post.id, amount: tipAmount, token: QUICK_TIP_TOKEN });
    if (sent) closeTipPanel();
  };

  const handleRetryTip = async () => {
    const sent = await retry();
    if (sent) closeTipPanel();
  };

  return (
    <View
      style={[
        styles.wrapper,
        tipPanelOpen && styles.wrapperWithPanel,
        tipPanelOpen && tipError ? styles.wrapperWithError : null,
      ]}
    >
      <PanGestureHandler
        activeOffsetX={[-20, 20]}
        failOffsetY={[-10, 10]}
        onHandlerStateChange={handleSwipe}
      >
        <Animated.View
          style={[styles.card, tipPanelOpen && { transform: [{ translateX: -TIP_PANEL_WIDTH }] }]}
          // The open tip panel covers the card, so keep focus out of it.
          accessibilityElementsHidden={tipPanelOpen}
          importantForAccessibility={tipPanelOpen ? "no-hide-descendants" : "auto"}
        >
          <View style={styles.header}>
            <Pressable
              onPress={() =>
                router.push(`/profile/${post.author}` as Parameters<typeof router.push>[0])
              }
              accessibilityRole="button"
              accessibilityLabel={`Open ${post.username}'s profile`}
            >
              <Animated.View
                style={styles.avatar}
                sharedTransitionTag={reduceMotion ? undefined : `avatar-${post.author}`}
              >
                <Text style={styles.avatarText}>{post.username.charAt(0).toUpperCase()}</Text>
              </Animated.View>
            </Pressable>
            <View style={styles.meta}>
              <Animated.Text
                style={styles.username}
                sharedTransitionTag={reduceMotion ? undefined : `username-${post.author}`}
              >
                {post.username}
              </Animated.Text>
              <Text style={styles.address}>{shortAddress(post.author)}</Text>
            </View>
            <View style={styles.timeContainer}>
              <Text style={styles.time}>{timeLabel ?? formatTimestamp(post.timestamp)}</Text>
              {post.sync_status === "pending" && (
                <Text style={styles.pendingBadge}>⏳ Syncing</Text>
              )}
              {post.sync_status === "failed" && <Text style={styles.failedBadge}>⚠️ Failed</Text>}
            </View>
          </View>

          <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`Open post by ${post.username}: ${post.content}`}
          >
            <Text style={styles.content}>{post.content}</Text>
          </Pressable>

          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                liked
                  ? `Post already liked, ${likeCount} ${likeCount === 1 ? "like" : "likes"}`
                  : `Like post, currently ${likeCount} ${likeCount === 1 ? "like" : "likes"}`
              }
              accessibilityHint={isOffline ? "Unavailable while offline" : undefined}
              accessibilityState={{ disabled: liked || pending || isOffline, selected: liked }}
              disabled={liked || pending || isOffline}
              onPress={handleLikePress}
              style={({ pressed }) => [
                styles.likeButton,
                liked && styles.likeButtonLiked,
                pressed && !liked && !pending && !isOffline && styles.likeButtonPressed,
              ]}
            >
              <View style={styles.likeInner}>
                <Text style={[styles.likeIcon, liked && styles.likeIconLiked]}>
                  {liked ? "♥" : "♡"}
                </Text>
                <View
                  style={[styles.likeBadge, liked && styles.likeBadgeLiked]}
                  testID="like-count-badge"
                >
                  <Text
                    style={[styles.likeBadgeText, liked && styles.likeBadgeTextLiked]}
                    testID="like-count-text"
                  >
                    {likeCount}
                  </Text>
                </View>
              </View>
            </Pressable>
            {/* The swipe gesture is not available to screen readers; this is. */}
            <Pressable
              onPress={() => setTipPanelOpen(true)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Tip post, ${post.tip_total.toFixed(2)} XLM received`}
            >
              <Text style={styles.stat}>💰 {post.tip_total.toFixed(2)}</Text>
            </Pressable>
          </View>
          {isOffline && <Text style={styles.offlineHint}>Unavailable while offline</Text>}
        </Animated.View>
      </PanGestureHandler>

      {tipPanelOpen && (
        <View style={styles.tipPanel} testID="tip-panel">
          <View style={styles.tipPanelHeader}>
            <Text style={styles.tipPanelTitle} accessibilityRole="header">
              Tip this post
            </Text>
            <Pressable
              onPress={closeTipPanel}
              disabled={tipPending}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close tip options"
              accessibilityState={{ disabled: tipPending }}
            >
              <Text style={styles.tipPanelClose}>✕</Text>
            </Pressable>
          </View>
          <View style={styles.tipPanelOptions} accessibilityRole="radiogroup">
            {QUICK_TIPS.map((amount) => (
              <Pressable
                key={amount}
                style={[styles.tipOption, amount === tipAmount && styles.tipOptionSelected]}
                onPress={() => selectTipAmount(amount)}
                disabled={tipPending}
                accessibilityRole="radio"
                accessibilityLabel={`Tip ${amount} XLM`}
                accessibilityState={{ checked: amount === tipAmount, disabled: tipPending }}
              >
                <Text style={styles.tipOptionText}>{amount} XLM</Text>
              </Pressable>
            ))}
            <Pressable
              style={styles.tipOption}
              onPress={() => {
                closeTipPanel();
                setCustomTipOpen(true);
              }}
              disabled={tipPending}
              accessibilityRole="button"
              accessibilityLabel="Enter a custom tip amount"
              accessibilityState={{ disabled: tipPending }}
            >
              <Text style={styles.tipOptionText}>Custom</Text>
            </Pressable>
          </View>
          {tipError ? (
            <ErrorState
              variant="inline"
              message={tipError}
              onRetry={unconfirmed ? undefined : () => void handleRetryTip()}
              retryAccessibilityLabel="Retry sending tip"
              testID="quick-tip-error"
            />
          ) : null}
          <Pressable
            style={[styles.tipPanelConfirm, !canTip && styles.tipPanelConfirmDisabled]}
            onPress={() => void handleConfirmTip()}
            disabled={!canTip}
            accessibilityRole="button"
            accessibilityLabel={tipAmount === null ? "Send tip" : `Send ${tipAmount} XLM tip`}
            accessibilityHint={tipAmount === null ? "Choose an amount first" : undefined}
            accessibilityState={{ disabled: !canTip, busy: tipPending }}
          >
            <Text style={styles.tipPanelConfirmText}>{tipPending ? "Confirming..." : "Tip"}</Text>
          </Pressable>
        </View>
      )}

      {customTipOpen && (
        <TipModal
          visible
          postId={post.id}
          authorName={post.username}
          onClose={() => setCustomTipOpen(false)}
        />
      )}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    wrapper: {
      overflow: "hidden",
    },
    // The panel overlays the card, so a short post must grow to fit it.
    wrapperWithPanel: {
      minHeight: 200,
    },
    wrapperWithError: {
      minHeight: 330,
    },
    card: {
      backgroundColor: theme.colors.surface.surface1,
      borderRadius: 12,
      padding: 16,
      marginHorizontal: 16,
      marginVertical: 6,
      borderWidth: 1,
      borderColor: theme.colors.surface.border,
    },
    skeleton: {
      opacity: 0.8,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 10,
    },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: theme.colors.brand.primary,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 10,
    },
    avatarText: {
      color: theme.colors.text.onBrand,
      fontWeight: "700",
      fontSize: 16,
    },
    meta: {
      flex: 1,
    },
    username: {
      color: theme.colors.text.primary,
      fontWeight: "600",
      fontSize: 14,
    },
    address: {
      color: theme.colors.text.secondary,
      fontSize: 11,
      fontFamily: "monospace",
    },
    time: {
      color: theme.colors.text.secondary,
      fontSize: 11,
    },
    timeContainer: {
      alignItems: "flex-end",
    },
    pendingBadge: {
      fontSize: 9,
      color: theme.colors.text.secondary,
      marginTop: 2,
    },
    failedBadge: {
      fontSize: 9,
      color: theme.colors.semantic?.error ?? "#EF4444",
      fontWeight: "700",
      marginTop: 2,
    },
    content: {
      color: theme.colors.text.primary,
      fontSize: 14,
      lineHeight: 20,
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      marginTop: 12,
      gap: 16,
    },
    likeButton: {
      minHeight: 32,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.surface.border,
      paddingHorizontal: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    likeButtonLiked: {
      borderColor: theme.colors.brand.primary,
      backgroundColor: theme.colors.brand.primaryLight,
    },
    likeButtonPressed: {
      opacity: 0.82,
    },
    likeInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    likeIcon: {
      fontSize: 16,
      color: theme.colors.text.secondary,
      lineHeight: 18,
    },
    likeIconLiked: {
      color: theme.colors.brand.primary,
    },
    likeBadge: {
      minWidth: 22,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: theme.colors.surface.surface2,
      alignItems: "center",
      justifyContent: "center",
    },
    likeBadgeLiked: {
      backgroundColor: theme.colors.brand.primaryLight,
    },
    likeBadgeText: {
      color: theme.colors.text.secondary,
      fontSize: 11,
      fontWeight: "700",
    },
    likeBadgeTextLiked: {
      color: theme.colors.brand.primary,
    },
    stat: {
      color: theme.colors.text.secondary,
      fontSize: 12,
      fontWeight: "700",
    },
    statLiked: {
      color: theme.colors.brand.primary,
    },
    offlineHint: {
      color: theme.colors.semantic?.error ?? "#EF4444",
      fontSize: 10,
    },
    skeletonBlock: {
      backgroundColor: theme.colors.surface.surface2,
    },
    skeletonLine: {
      height: 12,
      borderRadius: 6,
      backgroundColor: theme.colors.surface.surface2,
    },
    tipPanel: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      width: TIP_PANEL_WIDTH,
      backgroundColor: theme.colors.surface.surface2,
      borderLeftWidth: 1,
      borderLeftColor: theme.colors.surface.border,
      padding: 20,
    },
    tipPanelHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 16,
    },
    tipPanelTitle: {
      color: theme.colors.text.primary,
      fontSize: 18,
      fontWeight: "600",
    },
    tipPanelClose: {
      color: theme.colors.text.secondary,
    },
    tipPanelOptions: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 16,
    },
    tipOption: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      backgroundColor: theme.colors.surface.surface1,
      borderRadius: 20,
      minWidth: 50,
      borderWidth: 1,
      borderColor: "transparent",
    },
    tipOptionSelected: {
      borderColor: theme.colors.brand.primary,
    },
    tipOptionText: {
      color: theme.colors.text.primary,
      fontSize: 12,
    },
    tipPanelConfirm: {
      marginTop: 16,
      paddingVertical: 8,
      backgroundColor: theme.colors.brand.primary,
      borderRadius: 8,
    },
    tipPanelConfirmDisabled: {
      opacity: 0.55,
    },
    tipPanelConfirmText: {
      color: "white",
      textAlign: "center",
      fontSize: 14,
      fontWeight: "500",
    },
  });
}
