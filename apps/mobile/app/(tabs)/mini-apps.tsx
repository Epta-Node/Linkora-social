import React, { useCallback } from "react";
import { Alert, FlatList, StyleSheet } from "react-native";
import { useRouter } from "expo-router";

import { MiniAppIcon, MiniApp } from "../../components/MiniAppIcon";
import { EmptyState } from "../../components/EmptyState";
import { useInstalledApps } from "../../mini-apps/store";
import { useI18n } from "../../i18n";

export default function MiniAppsScreen() {
  const router = useRouter();
  const { apps, uninstall } = useInstalledApps();
  const { t } = useI18n();

  const handlePress = useCallback(
    (app: MiniApp) => {
      // #1551 — only the id is passed; the mini-app screen resolves entry/name
      // from the installed-app record itself rather than trusting the route.
      router.push(`/mini-app/${app.id}` as Parameters<typeof router.push>[0]);
    },
    [router]
  );

  const handleLongPress = useCallback(
    (app: MiniApp) => {
      Alert.alert(
        t("miniApps.uninstallTitle", { name: app.name }),
        t("miniApps.uninstallMessage"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("miniApps.uninstall"),
            style: "destructive",
            onPress: () => uninstall(app.id),
          },
        ]
      );
    },
    [uninstall, t]
  );

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={apps.length === 0 ? styles.emptyContainer : styles.listContent}
      data={apps}
      keyExtractor={(item) => item.id}
      numColumns={3}
      columnWrapperStyle={apps.length > 0 ? styles.row : undefined}
      renderItem={({ item }) => (
        <MiniAppIcon app={item} onPress={handlePress} onLongPress={handleLongPress} />
      )}
      ListEmptyComponent={
        <EmptyState
          title={t("miniApps.emptyTitle")}
          description={t("miniApps.emptyDescription")}
          actionText={t("miniApps.emptyAction")}
          onActionPress={() => router.push("/(tabs)/explore" as Parameters<typeof router.push>[0])}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 32,
  },
  emptyContainer: {
    flex: 1,
  },
  row: {
    justifyContent: "flex-start",
  },
});
