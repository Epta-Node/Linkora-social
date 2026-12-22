import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { BottomSheet } from "../components/BottomSheet";
import { useTheme } from "../theme/useTheme";

export type TipConfirmSheetProps = {
  /** Recipient Stellar address (G...). */
  recipient: string;
  /** Display amount (e.g. "5" or "2.5"). */
  amount: string;
  /** Asset symbol (defaults to "XLM"). */
  asset?: string;
  /** Optional post ID associated with the tip. */
  postId?: number | string;
  /** Name of the mini app requesting the tip. */
  appName?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Defaults to `true` so call sites that mount the sheet on demand keep working. */
  visible?: boolean;
};

/**
 * Tip confirmation sheet surfaced by the mini-app host shell (#2095).
 *
 * Rendered in the shared gesture-driven `BottomSheet`. Every dismissal path
 * (swipe down, backdrop tap, hardware back, Cancel button) triggers `onCancel`,
 * so a tip transaction is only ever submitted through explicit user confirmation.
 */
export function TipConfirmSheet({
  recipient,
  amount,
  asset = "XLM",
  postId,
  appName = "This mini app",
  onConfirm,
  onCancel,
  visible = true,
}: TipConfirmSheetProps) {
  const { theme } = useTheme();
  const colors = theme.colors;

  return (
    <BottomSheet
      visible={visible}
      onClose={onCancel}
      title="Confirm Tip"
      accessibilityLabel="Confirm tip"
      testID="tip-confirm-sheet"
    >
      <Text style={[styles.description, { color: colors.text.secondary }]}>
        {appName} wants to send a tip from your connected wallet:
      </Text>

      <View
        style={[styles.summaryBox, { backgroundColor: colors.surface.background }]}
        accessible
        accessibilityLabel={`Tip ${amount} ${asset} to ${recipient}`}
      >
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text.secondary }]}>Amount</Text>
          <Text style={[styles.amountValue, { color: colors.text.primary }]}>
            {amount} {asset}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text.secondary }]}>Recipient</Text>
          <Text selectable style={[styles.addressValue, { color: colors.text.primary }]}>
            {recipient}
          </Text>
        </View>

        {postId !== undefined ? (
          <View style={styles.row}>
            <Text style={[styles.label, { color: colors.text.secondary }]}>Post ID</Text>
            <Text style={[styles.value, { color: colors.text.primary }]}>#{postId}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.actions}>
        <Pressable
          onPress={onCancel}
          style={[styles.button, styles.cancelButton, { borderColor: colors.surface.borderStrong }]}
          accessibilityRole="button"
          accessibilityLabel="Cancel tip"
        >
          <Text style={[styles.buttonText, { color: colors.text.primary }]}>Cancel</Text>
        </Pressable>
        <Pressable
          onPress={onConfirm}
          style={[styles.button, { backgroundColor: colors.brand.primary }]}
          accessibilityRole="button"
          accessibilityLabel="Confirm and send tip"
        >
          <Text style={[styles.buttonText, styles.confirmText, { color: colors.text.onBrand }]}>
            Send Tip
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  description: {
    fontSize: 14,
    marginBottom: 12,
  },
  summaryBox: {
    borderRadius: 10,
    padding: 14,
    gap: 10,
    marginBottom: 16,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
  },
  amountValue: {
    fontSize: 16,
    fontWeight: "700",
  },
  addressValue: {
    flex: 1,
    fontSize: 12,
    fontFamily: "monospace",
    textAlign: "right",
  },
  value: {
    fontSize: 14,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    gap: 12,
  },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButton: {
    borderWidth: 1,
    backgroundColor: "transparent",
  },
  buttonText: {
    fontSize: 16,
  },
  confirmText: {
    fontWeight: "600",
  },
});
