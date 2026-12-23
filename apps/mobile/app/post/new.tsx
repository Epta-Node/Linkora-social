"use client";
import React, { useMemo, useState, useCallback } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { useWallet } from "../../hooks/useWallet";
import { useTheme } from "../../theme/useTheme";
import { useToast } from "../../context/ToastContext";
import { useProfile } from "../../hooks/useProfile";
import { useNetworkContext } from "../../context/NetworkContext";
import { useNetwork } from "../../hooks/useNetwork";
import { addOptimisticPost } from "../../utils/db";
import { getSyncPendingPostsOptions, syncPendingPosts } from "../../utils/sync";
import { notifyFeedUpdate } from "../../hooks/useFeed";
import { impact } from "../../utils/haptics";
import {
  POST_CONTENT_FALLBACK_MAX_BYTES,
  postContentTooLongMessage,
  utf8ByteLength,
} from "@linkora/types";

// ── Constants ────────────────────────────────────────────────────────────────

// The post-body limit comes from the shared composer schema in @linkora/types
// (issue #2059): the contract enforces UTF-8 bytes, so the composer counts
// bytes — not JS string length — and renders the schema's own error messages.

// ── Screen ───────────────────────────────────────────────────────────────────

export default function CreatePostScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { address, connected } = useWallet();
  const { profile } = useProfile(address ?? "");
  const { showPending, showSuccess, showError, dismissToast } = useToast();
  const { contractId, rpcUrl, network } = useNetworkContext();
  const { isOffline } = useNetwork();

  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Byte-aware budget: the on-chain limit is UTF-8 bytes, not UTF-16 units.
  const contentBytes = utf8ByteLength(content);
  const remaining = POST_CONTENT_FALLBACK_MAX_BYTES - contentBytes;
  const overLimit = remaining < 0;
  const isEmpty = content.trim().length === 0;
  const submitDisabled = isEmpty || overLimit || submitting || !connected || isOffline;

  const counterColor = useMemo(() => {
    if (overLimit) return theme.colors.semantic?.error ?? "#EF4444";
    if (remaining <= 20) return theme.colors.semantic?.warning ?? "#F59E0B";
    return theme.colors.text.secondary;
  }, [overLimit, remaining, theme]);

  const handleSubmit = useCallback(async () => {
    if (submitDisabled || !address) return;

    setSubmitting(true);
    showPending();

    try {
      const username = profile?.username || `${address.slice(0, 8)}…${address.slice(-6)}`;

      // 1. Add optimistic post to SQLite
      const localId = await addOptimisticPost(address, content.trim(), username, network.id);

      // 2. Notify the feed hook that SQLite has changed
      notifyFeedUpdate();

      dismissToast();
      showSuccess(localId);
      await impact("heavy");

      // 3. Navigate back to feed immediately
      router.replace("/(tabs)/feed" as Parameters<typeof router.replace>[0]);

      // 4. Submit to blockchain in background
      void syncPendingPosts(getSyncPendingPostsOptions(contractId, rpcUrl, network.id)).then(() => {
        notifyFeedUpdate();
      });
    } catch (err) {
      await impact("heavy");
      dismissToast();
      showError(err instanceof Error ? err.message : "Failed to publish post.");
      setSubmitting(false);
    }
  }, [
    submitDisabled,
    address,
    content,
    router,
    showPending,
    showSuccess,
    showError,
    dismissToast,
    profile,
    contractId,
    rpcUrl,
    network.id,
  ]);

  const styles = useMemo(() => createStyles(theme), [theme]);

  // ── Not connected guard ───────────────────────────────────────────────────
  if (!connected) {
    return (
      <View style={styles.guard}>
        <Text style={styles.guardText}>Connect your wallet to create a post.</Text>
        <TouchableOpacity
          style={styles.connectBtn}
          onPress={() => router.push("/connect" as Parameters<typeof router.push>[0])}
          accessibilityRole="button"
          accessibilityLabel="Connect wallet"
        >
          <Text style={styles.connectBtnText}>Connect Wallet</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {/* Composer */}
        <View style={styles.composerCard}>
          {/* Author hint */}
          <Text style={styles.authorHint} numberOfLines={1} accessibilityLabel="Your address">
            {`${address!.slice(0, 8)}…${address!.slice(-6)}`}
          </Text>

          {/* Text input */}
          <TextInput
            style={[styles.input, overLimit && styles.inputError]}
            value={content}
            onChangeText={setContent}
            placeholder="What's on your mind?"
            placeholderTextColor={theme.colors.text.secondary}
            multiline
            maxLength={POST_CONTENT_FALLBACK_MAX_BYTES + 20} // soft cap; hard byte validation below
            editable={!submitting}
            autoFocus
            accessibilityLabel="Post content"
            accessibilityHint={`Maximum ${POST_CONTENT_FALLBACK_MAX_BYTES} bytes`}
          />

          {/* Over-limit error: before the footer, so it is read before Publish */}
          {overLimit && (
            <Text style={styles.errorMsg} accessibilityRole="alert">
              {postContentTooLongMessage(POST_CONTENT_FALLBACK_MAX_BYTES, contentBytes)}
            </Text>
          )}

          {/* Footer: counter + submit */}
          <View style={styles.footer}>
            {/* Character counter */}
            <Text
              style={[styles.counter, { color: counterColor }]}
              accessibilityLabel={`${remaining} bytes remaining`}
              accessibilityLiveRegion="polite"
            >
              {remaining}
            </Text>

            {/* Submit button */}
            <TouchableOpacity
              style={[styles.submitBtn, submitDisabled && styles.submitBtnDisabled]}
              onPress={handleSubmit}
              disabled={submitDisabled}
              accessibilityRole="button"
              accessibilityLabel="Publish post"
              accessibilityHint={isOffline ? "Unavailable while offline" : undefined}
              accessibilityState={{ disabled: submitDisabled, busy: submitting }}
            >
              {submitting ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={styles.submitBtnText}>Post</Text>
              )}
            </TouchableOpacity>
          </View>
          {isOffline && <Text style={styles.offlineHint}>Unavailable while offline</Text>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    flex: {
      flex: 1,
      backgroundColor: theme.colors.surface.background,
    },
    scroll: {
      flex: 1,
    },
    content: {
      padding: 16,
    },
    composerCard: {
      backgroundColor: theme.colors.surface.surface1,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.surface.border,
      padding: 16,
    },
    authorHint: {
      color: theme.colors.text.secondary,
      fontSize: 12,
      fontFamily: "monospace",
      marginBottom: 10,
    },
    input: {
      color: theme.colors.text.primary,
      fontSize: 16,
      lineHeight: 24,
      minHeight: 120,
      textAlignVertical: "top",
      borderWidth: 1,
      borderColor: theme.colors.surface.border,
      borderRadius: 8,
      padding: 10,
      backgroundColor: theme.colors.surface.background,
    },
    inputError: {
      borderColor: theme.colors.semantic?.error ?? "#EF4444",
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
    },
    counter: {
      fontSize: 14,
      fontWeight: "600",
    },
    offlineHint: {
      color: theme.colors.semantic?.error ?? "#EF4444",
      fontSize: 12,
      marginTop: 8,
    },
    submitBtn: {
      minHeight: 44,
      minWidth: 88,
      backgroundColor: theme.colors.brand?.primary ?? "#7C3AED",
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    submitBtnDisabled: {
      opacity: 0.5,
    },
    submitBtnText: {
      color: "#ffffff",
      fontSize: 15,
      fontWeight: "700",
    },
    errorMsg: {
      color: theme.colors.semantic?.error ?? "#EF4444",
      fontSize: 12,
      marginTop: 6,
    },
    guard: {
      flex: 1,
      backgroundColor: theme.colors.surface.background,
      alignItems: "center",
      justifyContent: "center",
      padding: 32,
    },
    guardText: {
      color: theme.colors.text.secondary,
      fontSize: 15,
      textAlign: "center",
      marginBottom: 20,
    },
    connectBtn: {
      minHeight: 48,
      backgroundColor: theme.colors.brand?.primary ?? "#7C3AED",
      borderRadius: 10,
      paddingHorizontal: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    connectBtnText: {
      color: "#ffffff",
      fontSize: 15,
      fontWeight: "700",
    },
  });
}
