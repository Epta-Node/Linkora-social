import React from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { useI18n } from "../../i18n";
import { useTheme } from "../../theme/useTheme";
import { EmptyState } from "./EmptyState";

/** Shown when a link names something the app cannot open (#2066). */
export function LinkNotFound(): JSX.Element {
  const router = useRouter();
  const { theme } = useTheme();
  const { t } = useI18n();

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.surface.background }]}>
      <EmptyState
        icon="🔗"
        title={t("links.notFoundTitle")}
        subtitle={t("links.notFoundSubtitle")}
        actionLabel={t("links.goToFeed")}
        // replace: the broken link should not stay in the back stack.
        onAction={() => router.replace("/feed" as Parameters<typeof router.replace>[0])}
        testID="link-not-found"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
