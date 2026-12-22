import React from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import { useRouter } from "expo-router";

import type { StellarNetworkId } from "../../context/NetworkContext";
import { useNetwork } from "../../hooks/useNetwork";
import { useTheme } from "../../theme/useTheme";
import {
  clearCustomIndexerUrl,
  loadCustomIndexerUrl,
  saveCustomIndexerUrl,
} from "../../utils/indexerConfig";
import { changeBiometricsEnabled } from "../../utils/biometric-signer";
import { getBiometricsEnabled } from "../../utils/secureStorage";
import { useI18n } from "../../i18n";
import { onboardingRoute } from "../../utils/onboarding";

export default function SettingsScreen(): React.JSX.Element {
  const router = useRouter();
  const {
    network,
    rpcUrl,
    contractId,
    warning,
    isMainnet,
    setSelectedNetwork,
    setRpcUrl,
    resetRpcUrl,
    resetSettings,
  } = useNetwork();
  const [draftRpcUrl, setDraftRpcUrl] = React.useState(rpcUrl);
  const [draftIndexerUrl, setDraftIndexerUrl] = React.useState("");
  const [message, setMessage] = React.useState<string | null>(null);
  // null until the saved choice has been read; the switch stays disabled.
  const [biometrics, setBiometrics] = React.useState<boolean | null>(null);
  const { theme, preference, setPreference } = useTheme();
  const { t, locale, locales, setLocale } = useI18n();

  React.useEffect(() => {
    setDraftRpcUrl(rpcUrl);
  }, [rpcUrl]);

  React.useEffect(() => {
    let active = true;
    loadCustomIndexerUrl()
      .then((saved) => {
        if (active && saved) setDraftIndexerUrl(saved);
      })
      .catch(() => {
        // ignore initial load failures
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    getBiometricsEnabled()
      .then((enabled) => {
        if (active) setBiometrics(enabled);
      })
      .catch(() => {
        // Leave the switch disabled rather than show a choice we could not read.
      });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleBiometrics = async (enabled: boolean) => {
    setMessage(null);
    try {
      if (await changeBiometricsEnabled(enabled)) {
        setBiometrics(enabled);
        setMessage(t(enabled ? "settings.biometricsOn" : "settings.biometricsOff"));
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.biometricsFailed");
      Alert.alert(t("settings.biometricsFailed"), text);
    }
  };

  const handleSelectNetwork = async (next: StellarNetworkId) => {
    if (next === network.id) return;
    setMessage(null);
    try {
      await setSelectedNetwork(next);
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.networkFailed");
      Alert.alert(t("settings.networkFailed"), text);
    }
  };

  const handleSaveIndexerUrl = async () => {
    setMessage(null);
    try {
      const saved = await saveCustomIndexerUrl(draftIndexerUrl);
      setDraftIndexerUrl(saved);
      setMessage(t("settings.indexerSaved"));
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.invalidIndexer");
      Alert.alert(t("settings.invalidIndexer"), text);
    }
  };

  const handleResetIndexerUrl = async () => {
    setMessage(null);
    try {
      await clearCustomIndexerUrl();
      setDraftIndexerUrl("");
      setMessage(t("settings.indexerReset"));
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.resetIndexerFailed");
      Alert.alert(t("settings.resetFailed"), text);
    }
  };

  const handleSaveRpc = async () => {
    setMessage(null);
    try {
      await setRpcUrl(draftRpcUrl);
      setMessage(t("settings.rpcSaved"));
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.invalidRpc");
      Alert.alert(t("settings.invalidRpc"), text);
    }
  };

  // #1595 — persisting/resetting settings touches the keychain; a failure here
  // must be reported, not thrown into the void.
  const handleReset = async () => {
    setMessage(null);
    try {
      await resetRpcUrl();
      setMessage(t("settings.rpcReset"));
    } catch (err) {
      const text = err instanceof Error ? err.message : t("settings.resetRpcFailed");
      Alert.alert(t("settings.resetFailed"), text);
    }
  };

  const handleResetAll = () => {
    Alert.alert(t("settings.resetAllTitle"), t("settings.resetAllMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("settings.reset"),
        style: "destructive",
        onPress: async () => {
          try {
            await resetSettings();
            setMessage(t("settings.resetAllDone"));
          } catch (err) {
            const text = err instanceof Error ? err.message : t("settings.resetAllFailed");
            Alert.alert(t("settings.resetFailed"), text);
          }
        },
      },
    ]);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>{t("settings.eyebrow")}</Text>
      <Text style={styles.title}>{t("settings.title")}</Text>
      <Text style={styles.subtitle}>{t("settings.subtitle")}</Text>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.appearance")}</Text>
        <View style={styles.buttonRow}>
          {(["system", "light", "dark"] as const).map((value) => (
            <Pressable
              key={value}
              style={[styles.networkButton, preference === value && styles.networkButtonActive]}
              onPress={() => setPreference(value)}
              accessibilityRole="button"
              accessibilityLabel={t("settings.useTheme", { theme: t(`settings.theme.${value}`) })}
              accessibilityState={{ selected: preference === value }}
            >
              <Text
                style={[
                  styles.networkButtonText,
                  preference === value && styles.networkButtonTextActive,
                ]}
              >
                {t(`settings.theme.${value}`)}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={[styles.helperText, { color: theme.colors.text.secondary }]}>
          {t("settings.themePreference", { theme: t(`settings.theme.${preference}`) })}
        </Text>
      </View>

      {warning ? (
        <View style={styles.warningBox} accessibilityRole="alert">
          <Text style={styles.warningTitle}>{t("settings.mainnetWarning")}</Text>
          <Text style={styles.warningText}>{warning}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.network")}</Text>
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.networkButton, !isMainnet ? styles.networkButtonActive : null]}
            onPress={() => handleSelectNetwork("TESTNET")}
            accessibilityRole="button"
            accessibilityLabel={t("settings.switchToTestnet")}
            accessibilityState={{ selected: !isMainnet }}
          >
            <Text style={[styles.networkButtonText, !isMainnet && styles.networkButtonTextActive]}>
              {t("settings.testnet")}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.networkButton, isMainnet ? styles.networkButtonActive : null]}
            onPress={() => handleSelectNetwork("MAINNET")}
            accessibilityRole="button"
            accessibilityLabel={t("settings.switchToMainnet")}
            accessibilityState={{ selected: isMainnet }}
          >
            <Text style={[styles.networkButtonText, isMainnet && styles.networkButtonTextActive]}>
              {t("settings.mainnet")}
            </Text>
          </Pressable>
        </View>
        <Text style={styles.helperText}>
          {t("settings.activeNetwork", { network: network.label })}
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.security")}</Text>
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>{t("settings.biometrics")}</Text>
          <Switch
            value={biometrics === true}
            onValueChange={handleToggleBiometrics}
            disabled={biometrics === null}
            accessibilityRole="switch"
            accessibilityLabel={t("settings.biometrics")}
          />
        </View>
        <Text style={styles.helperText}>{t("settings.biometricsHint")}</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.rpcEndpoint")}</Text>
        <TextInput
          value={draftRpcUrl}
          onChangeText={setDraftRpcUrl}
          placeholder="https://..."
          placeholderTextColor="#64748b"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel={t("settings.rpcEndpoint")}
        />
        <View style={styles.buttonRow}>
          <Pressable
            style={styles.secondaryButton}
            onPress={handleReset}
            accessibilityRole="button"
            accessibilityLabel={t("settings.resetRpcLabel")}
          >
            <Text style={styles.secondaryButtonText}>{t("settings.resetDefault")}</Text>
          </Pressable>
          <Pressable
            style={styles.primaryButton}
            onPress={handleSaveRpc}
            accessibilityRole="button"
            accessibilityLabel={t("settings.saveRpcLabel")}
          >
            <Text style={styles.primaryButtonText}>{t("settings.saveRpc")}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.indexerUrl")}</Text>
        <TextInput
          value={draftIndexerUrl}
          onChangeText={setDraftIndexerUrl}
          placeholder="https://indexer.example.com"
          placeholderTextColor="#64748b"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
          accessibilityLabel={t("settings.customIndexerUrl")}
        />
        <View style={styles.buttonRow}>
          <Pressable
            style={styles.secondaryButton}
            onPress={handleResetIndexerUrl}
            accessibilityRole="button"
            accessibilityLabel={t("settings.resetIndexerLabel")}
          >
            <Text style={styles.secondaryButtonText}>{t("settings.resetDefault")}</Text>
          </Pressable>
          <Pressable
            style={styles.primaryButton}
            onPress={handleSaveIndexerUrl}
            accessibilityRole="button"
            accessibilityLabel={t("settings.saveIndexerLabel")}
          >
            <Text style={styles.primaryButtonText}>{t("settings.saveIndexer")}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("settings.contractId")}</Text>
        <View style={styles.codeBox}>
          <Text style={styles.code}>{contractId}</Text>
        </View>
      </View>

      <View style={styles.section}>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => router.push("/settings/blocked" as Parameters<typeof router.push>[0])}
          accessibilityRole="button"
          accessibilityLabel={t("settings.manageBlocked")}
        >
          <Text style={styles.secondaryButtonText}>{t("settings.manageBlocked")}</Text>
        </Pressable>
        {/* #2075 — the first-launch walkthrough can be replayed at any time. */}
        <Pressable
          style={[styles.secondaryButton, styles.stackedButton]}
          onPress={() => router.push(onboardingRoute(true) as Parameters<typeof router.push>[0])}
          accessibilityRole="button"
          accessibilityLabel={t("settings.replayWalkthrough")}
          accessibilityHint={t("settings.replayWalkthroughHint")}
          testID="settings-replay-onboarding"
        >
          <Text style={styles.secondaryButtonText}>{t("settings.replayWalkthrough")}</Text>
        </Pressable>
      </View>

      {/* #2076 — listed from the catalog registry; shown once a second locale ships. */}
      {locales.length > 1 ? (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{t("settings.language")}</Text>
          <View style={styles.buttonRow}>
            {locales.map((entry) => (
              <Pressable
                key={entry.locale}
                style={[
                  styles.networkButton,
                  locale === entry.locale && styles.networkButtonActive,
                ]}
                onPress={() => void setLocale(entry.locale)}
                accessibilityRole="button"
                accessibilityLabel={t("settings.useLanguage", { language: entry.name })}
                accessibilityState={{ selected: locale === entry.locale }}
              >
                <Text
                  style={[
                    styles.networkButtonText,
                    locale === entry.locale && styles.networkButtonTextActive,
                  ]}
                >
                  {entry.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <Pressable
          style={styles.dangerButton}
          onPress={handleResetAll}
          accessibilityRole="button"
          accessibilityLabel={t("settings.resetAll")}
        >
          <Text style={styles.dangerButtonText}>{t("settings.resetAll")}</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  content: {
    padding: 24,
    paddingBottom: 40,
  },
  eyebrow: {
    color: "#818cf8",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  title: {
    color: "#f8fafc",
    fontSize: 28,
    fontWeight: "900",
    lineHeight: 34,
    marginBottom: 10,
  },
  subtitle: {
    color: "#94a3b8",
    fontSize: 14,
    lineHeight: 22,
    marginBottom: 20,
  },
  warningBox: {
    backgroundColor: "#3f1d1d",
    borderWidth: 1,
    borderColor: "#7f1d1d",
    borderRadius: 18,
    padding: 16,
    marginBottom: 20,
  },
  warningTitle: {
    color: "#fecaca",
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 6,
    textTransform: "uppercase",
  },
  warningText: {
    color: "#fecaca",
    fontSize: 13,
    lineHeight: 19,
  },
  section: {
    backgroundColor: "#111827",
    borderWidth: 1,
    borderColor: "#1f2937",
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
  },
  sectionLabel: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  networkButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    alignItems: "center",
    justifyContent: "center",
  },
  networkButtonActive: {
    backgroundColor: "#312e81",
    borderColor: "#6366f1",
  },
  networkButtonText: {
    color: "#cbd5e1",
    fontSize: 14,
    fontWeight: "700",
  },
  networkButtonTextActive: {
    color: "#e0e7ff",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  switchLabel: {
    flex: 1,
    color: "#e2e8f0",
    fontSize: 14,
    fontWeight: "700",
  },
  helperText: {
    color: "#94a3b8",
    fontSize: 12,
    marginTop: 10,
  },
  input: {
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#334155",
    color: "#f8fafc",
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  secondaryButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0f172a",
  },
  stackedButton: {
    flex: 0,
    marginTop: 10,
  },
  secondaryButtonText: {
    color: "#e2e8f0",
    fontSize: 14,
    fontWeight: "700",
  },
  primaryButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#6366f1",
  },
  primaryButtonText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },
  codeBox: {
    backgroundColor: "#0b1220",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1f2937",
    padding: 14,
  },
  code: {
    color: "#e2e8f0",
    fontSize: 12,
    fontFamily: "monospace",
    lineHeight: 18,
  },
  dangerButton: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#7f1d1d",
    backgroundColor: "#3f1d1d",
    alignItems: "center",
    justifyContent: "center",
  },
  dangerButtonText: {
    color: "#fecaca",
    fontSize: 14,
    fontWeight: "800",
  },
  message: {
    color: "#cbd5e1",
    fontSize: 13,
    textAlign: "center",
    marginTop: 6,
  },
});
