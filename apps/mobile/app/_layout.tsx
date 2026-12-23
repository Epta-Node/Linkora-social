import { Home } from "lucide-react-native";
import { Stack, useRouter } from "expo-router";
import { useEffect } from "react";
import { Linking, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { ColorValue, Pressable } from "react-native";

import { isPushEnabled } from "../notifications/featureFlag";
import { setupNotificationListeners } from "../notifications/notificationHandler";
import { registerForPushNotificationsAsync } from "../notifications/registerForPushNotifications";

import { WalletProvider } from "../context/WalletContext";
import { ToastProvider } from "../context/ToastContext";
import { NetworkProvider } from "../context/NetworkContext";
import { useNetwork } from "../hooks/useNetwork";
import { OfflineBanner } from "../components/OfflineBanner";
import { useWallet } from "../hooks/useWallet";
import { HeaderActions } from "./(tabs)/_layout";
import { ThemeProvider, useTheme } from "../theme/useTheme";
import { I18nProvider, useI18n } from "../i18n";

/**
 * Expo Router / React Navigation linking configuration.
 * Declares every deep-link pattern the app handles so the OS hands the URL
 * to the navigator rather than opening a browser.  app/+native-intent.ts
 * still validates every URL through parseDeepLink before the router navigates —
 * this config is purely for OS-level intent registration.
 *
 * Supported schemes:
 *   linkora://profile/<address or handle>
 *   linkora://post/<id>
 *   linkora://pool/<id>
 *   linkora://dm/<address>
 *   https://linkora.social/<resource>/<id>  (universal links / App Links)
 */
export const LINKING_CONFIG = {
  prefixes: ["linkora://", "https://linkora.social", "https://www.linkora.social"],
  config: {
    screens: {
      "(tabs)": {
        screens: {
          feed: "feed",
          explore: "explore",
          pools: "pools",
          profile: "profile",
          "mini-apps": "mini-apps",
        },
      },
      "post/[id]": "post/:id",
      "profile/[address]": "profile/:address",
      "pools/[id]": "pool/:id",
      "dm/[address]": "dm/:address",
      "dm/index": "dm",
      "mini-app/[id]": "mini-app/:id",
      connect: "connect",
    },
  },
};

/**
 * Header button to the feed, for a screen with nothing behind it: a link that
 * started the app opens its screen directly, so there is no back button (#2066).
 */
function HeaderHome({ tintColor }: { tintColor?: ColorValue }) {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <Pressable
      onPress={() => router.replace("/feed" as Parameters<typeof router.replace>[0])}
      accessibilityRole="button"
      accessibilityLabel={t("links.goToFeed")}
      hitSlop={12}
    >
      <Home color={tintColor} size={22} />
    </Pressable>
  );
}

/**
 * Root layout — wraps the entire app in the providers and mounts a Stack
 * navigator. The bottom tabs live in the `(tabs)` group (app/(tabs)/_layout.tsx)
 * and are pushed as a single stack entry, while detail views (post/[id],
 * profile/[address], pool/[id], dm/[address], ...) push on top of it. Pushing
 * onto a Stack is what gives detail screens the native iOS swipe-back gesture
 * and the Android header back button.
 *
 * Notification listeners and push-token registration are app-wide concerns and
 * live here. Deep links are handled in app/+native-intent.ts: the router opens
 * them itself, so a listener here would open the same screen twice (#2066).
 */
function RootNavigator() {
  const { address, connected } = useWallet();
  const { isOffline } = useNetwork();
  const { theme } = useTheme();
  const { t } = useI18n();

  useEffect(() => setupNotificationListeners(), []);

  useEffect(() => {
    if (!connected || !address) {
      return;
    }

    void registerForPushNotificationsAsync(address);
  }, [address, connected]);

  return (
    <>
      <OfflineBanner isOffline={isOffline} />
      <Stack
        screenOptions={({ navigation }) => ({
          headerStyle: {
            backgroundColor: theme.colors.surface.surface1,
          },
          headerTitleStyle: {
            color: theme.colors.text.primary,
            fontWeight: "700",
          },
          headerTintColor: theme.colors.text.primary,
          headerRight: () => <HeaderActions />,
          ...(navigation.canGoBack()
            ? {}
            : { headerLeft: ({ tintColor }) => <HeaderHome tintColor={tintColor} /> }),
        })}
      >
        {/* The tab navigator renders its own headers. */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/* First-launch walkthrough (#2075): full screen, no swipe-back. */}
        <Stack.Screen
          name="onboarding"
          options={{ headerShown: false, gestureEnabled: false, animation: "fade" }}
        />
        {/* Detail screens — pushed on top of the tabs, with a back button. */}
        <Stack.Screen name="connect" options={{ title: t("screens.connect") }} />
        <Stack.Screen name="wallet/scan" options={{ title: t("screens.walletScan") }} />
        <Stack.Screen name="wallet/qr" options={{ title: t("screens.walletQr") }} />
        <Stack.Screen
          name="post/[id]"
          options={{
            title: t("screens.post"),
            gestureEnabled: true,
            gestureDirection: "horizontal",
            fullScreenGestureEnabled: false,
            animation: "slide_from_right",
            animationDuration: 250,
          }}
        />
        <Stack.Screen name="mini-app/[id]" options={{ title: t("screens.miniApp") }} />
        <Stack.Screen name="mini-app/create-post" options={{ title: t("screens.createPost") }} />
        <Stack.Screen name="profile/[address]" options={{ title: t("screens.profile") }} />
        <Stack.Screen name="pool/[id]" options={{ title: t("screens.pool") }} />
        <Stack.Screen name="pools/[id]" options={{ title: t("screens.pool") }} />
        <Stack.Screen name="dm/[address]" options={{ title: t("screens.directMessage") }} />
        <Stack.Screen name="dm/index" options={{ title: t("screens.messages") }} />
        <Stack.Screen name="+not-found" options={{ title: t("screens.linkNotFound") }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemeProvider>
        <I18nProvider>
          <NetworkProvider>
            <WalletProvider>
              <ToastProvider>
                <RootNavigator />
              </ToastProvider>
            </WalletProvider>
          </NetworkProvider>
        </I18nProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
