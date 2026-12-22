import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useI18n, type MessageKey } from "../i18n";
import { useTheme } from "../theme/useTheme";
import { markOnboardingComplete } from "../utils/onboarding";

/**
 * First-launch walkthrough (#2075): three slides on what Linkora is, wallet
 * setup and tipping. app/index.tsx sends a new install here once; Settings
 * replays it with `?replay=1`.
 */
export const ONBOARDING_SLIDES: ReadonlyArray<{
  id: string;
  icon: string;
  title: MessageKey;
  body: MessageKey;
}> = [
  {
    id: "welcome",
    icon: "👋",
    title: "onboarding.slides.welcome.title",
    body: "onboarding.slides.welcome.body",
  },
  {
    id: "wallet",
    icon: "🔐",
    title: "onboarding.slides.wallet.title",
    body: "onboarding.slides.wallet.body",
  },
  {
    id: "tipping",
    icon: "💸",
    title: "onboarding.slides.tipping.title",
    body: "onboarding.slides.tipping.body",
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const { replay } = useLocalSearchParams<{ replay?: string }>();
  const { t } = useI18n();
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [index, setIndex] = useState(0);
  const [finishing, setFinishing] = useState(false);

  const slide = ONBOARDING_SLIDES[index]!;
  const isLast = index === ONBOARDING_SLIDES.length - 1;

  // Skipping counts as seen: the walkthrough shows once, and Settings can
  // bring it back.
  const finish = useCallback(async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      await markOnboardingComplete();
    } catch {
      // Storage failed: let the user in anyway; it shows again next launch.
    }
    if (replay && router.canGoBack?.()) {
      router.back();
    } else {
      router.replace("/feed" as Parameters<typeof router.replace>[0]);
    }
  }, [finishing, replay, router]);

  const next = useCallback(() => {
    if (isLast) {
      void finish();
    } else {
      setIndex((current) => current + 1);
    }
  }, [finish, isLast]);

  return (
    <View style={styles.container} testID="onboarding">
      <View style={styles.topBar}>
        {!isLast ? (
          <Pressable
            onPress={() => void finish()}
            accessibilityRole="button"
            accessibilityLabel={t("onboarding.skipLabel")}
            testID="onboarding-skip"
            hitSlop={12}
          >
            <Text style={styles.skip}>{t("onboarding.skip")}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.slide} testID={`onboarding-slide-${slide.id}`}>
        <Text
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {slide.icon}
        </Text>
        <Text style={styles.title} accessibilityRole="header">
          {t(slide.title)}
        </Text>
        <Text style={styles.body}>{t(slide.body)}</Text>
      </View>

      <View
        style={styles.dots}
        accessibilityRole="progressbar"
        accessibilityLabel={t("onboarding.progress", {
          current: index + 1,
          total: ONBOARDING_SLIDES.length,
        })}
        accessibilityValue={{ min: 1, max: ONBOARDING_SLIDES.length, now: index + 1 }}
      >
        {ONBOARDING_SLIDES.map((item, i) => (
          <View key={item.id} style={[styles.dot, i === index && styles.dotActive]} />
        ))}
      </View>

      <Pressable
        style={({ pressed }) => [styles.primary, pressed && styles.primaryPressed]}
        onPress={next}
        disabled={finishing}
        accessibilityRole="button"
        accessibilityLabel={isLast ? t("onboarding.doneLabel") : t("onboarding.nextLabel")}
        accessibilityState={{ disabled: finishing }}
        testID="onboarding-next"
      >
        <Text style={styles.primaryText}>
          {isLast ? t("onboarding.done") : t("onboarding.next")}
        </Text>
      </Pressable>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof useTheme>["theme"]) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.surface.background,
      paddingHorizontal: 24,
      paddingTop: 56,
      paddingBottom: 40,
    },
    topBar: {
      minHeight: 32,
      alignItems: "flex-end",
    },
    skip: {
      color: theme.colors.text.secondary,
      fontSize: 15,
      fontWeight: "700",
    },
    slide: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 16,
    },
    icon: {
      fontSize: 64,
    },
    title: {
      color: theme.colors.text.primary,
      fontSize: 28,
      fontWeight: "900",
      textAlign: "center",
    },
    body: {
      color: theme.colors.text.secondary,
      fontSize: 16,
      lineHeight: 24,
      textAlign: "center",
      maxWidth: 360,
    },
    dots: {
      flexDirection: "row",
      justifyContent: "center",
      gap: 8,
      marginBottom: 24,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.surface.borderStrong,
    },
    dotActive: {
      width: 24,
      backgroundColor: theme.colors.brand.primary,
    },
    primary: {
      minHeight: 52,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.brand.primary,
    },
    primaryPressed: {
      backgroundColor: theme.colors.brand.primaryHover,
    },
    primaryText: {
      color: theme.colors.text.onBrand,
      fontSize: 16,
      fontWeight: "800",
    },
  });
}
