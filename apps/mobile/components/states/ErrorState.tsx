import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

export interface ErrorStateProps {
  message: string;
  /** Re-runs the request that failed. Omit when repeating it would be unsafe. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Spoken label for the retry button, when `retryLabel` needs more context. */
  retryAccessibilityLabel?: string;
  title?: string;
  /** `screen` fills the available space; `inline` sits inside a list, sheet or card. */
  variant?: "screen" | "inline";
  testID?: string;
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = "Try again",
  retryAccessibilityLabel = retryLabel,
  title = "Something went wrong",
  variant = "screen",
  testID = "error-state",
}: ErrorStateProps): JSX.Element {
  const inline = variant === "inline";

  return (
    <View
      style={inline ? styles.inlineContainer : styles.container}
      testID={testID}
      accessibilityRole="alert"
      accessibilityLabel={`${title}. ${message}`}
    >
      {inline ? null : (
        <>
          <View
            style={styles.iconContainer}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Text style={styles.iconText}>!</Text>
          </View>
          <Text style={styles.title}>{title}</Text>
        </>
      )}
      <Text style={[styles.message, inline && styles.inlineMessage]}>{message}</Text>
      {onRetry ? (
        <Pressable
          style={({ pressed }) => [styles.actionButton, pressed && styles.actionButtonPressed]}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={retryAccessibilityLabel}
          testID={`${testID}-retry`}
        >
          <Text style={styles.actionLabel}>{retryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 48,
  },
  inlineContainer: {
    alignItems: "center",
    padding: 16,
    marginVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#7f1d1d",
    backgroundColor: "#3f1d1d",
  },
  inlineMessage: {
    marginBottom: 12,
  },
  iconContainer: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: "#3f1d1d",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#7f1d1d",
  },
  iconText: {
    color: "#fecaca",
    fontSize: 30,
    fontWeight: "900",
  },
  title: {
    color: "#f8fafc",
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 8,
  },
  message: {
    color: "#fca5a5",
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
    marginBottom: 22,
  },
  actionButton: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: "#7f1d1d",
    alignItems: "center",
    justifyContent: "center",
  },
  actionButtonPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
  actionLabel: {
    color: "#fecaca",
    fontSize: 14,
    fontWeight: "700",
  },
});
