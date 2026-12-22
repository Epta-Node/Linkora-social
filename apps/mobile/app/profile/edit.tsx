import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { useToast } from "../../context/ToastContext";
import { useWallet } from "../../hooks/useWallet";
import { useNetwork } from "../../hooks/useNetwork";
import { useSubmitTx } from "../../hooks/useSubmitTx";
import { compressAvatar, pickAvatar, uploadAvatar } from "../../utils/avatar";
import { loadProfile, saveAvatarUrl, saveConfirmedFields } from "../../utils/profileStore";

const CONTRACT_ADDRESS_RE = /^C[A-Z2-7]{55}$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;

function validateUsername(value: string): string | null {
  if (!value.trim()) return "Username is required.";
  if (!USERNAME_RE.test(value)) {
    return "Username must be 3–32 characters: letters, numbers, or underscores only.";
  }
  return null;
}

function validateCreatorToken(value: string): string | null {
  if (!value.trim()) return "Creator token address is required.";
  if (!CONTRACT_ADDRESS_RE.test(value.trim())) {
    return "Enter a contract address that starts with C.";
  }
  return null;
}

export default function EditProfileScreen() {
  const router = useRouter();
  const { address, connected } = useWallet();
  const { showPending, showSuccess, showError } = useToast();
  const { network } = useNetwork();
  const submitTx = useSubmitTx();

  const [username, setUsername] = useState("");
  const [creatorToken, setCreatorToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  /** The fields as last confirmed on-chain, to tell what the user changed. */
  const [saved, setSaved] = useState({ username: "", creatorToken: "" });
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  /** A compressed image on this device that has not been uploaded yet. */
  const [pendingAvatar, setPendingAvatar] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  useEffect(() => {
    if (!address) return;
    let active = true;
    loadProfile(address, network.id)
      .then((profile) => {
        if (!active) return;
        const current = {
          username: profile.username ?? "",
          creatorToken: profile.creatorToken ?? "",
        };
        setSaved(current);
        // Keep anything typed while the profile was loading.
        setUsername((value) => value || current.username);
        setCreatorToken((value) => value || current.creatorToken);
        setAvatarUrl((value) => value ?? profile.avatarUrl ?? null);
      })
      .catch(() => {
        // The form still works; the fields just start empty.
      });
    return () => {
      active = false;
    };
  }, [address, network.id]);

  const handlePickAvatar = async () => {
    setAvatarError(null);
    try {
      const picked = await pickAvatar();
      if (picked) setPendingAvatar(await compressAvatar(picked));
    } catch {
      setAvatarError("Could not open that image. Try another one.");
    }
  };

  const handleUsernameChange = (value: string) => {
    setUsername(value);
    if (usernameError) {
      setUsernameError(validateUsername(value));
    }
  };

  const handleSubmit = async () => {
    if (!connected || !address) {
      showError("Connect your wallet to edit your profile.");
      return;
    }

    const error = validateUsername(username);
    if (error) {
      setUsernameError(error);
      return;
    }

    const nextUsername = username.trim();
    const nextToken = creatorToken.trim();
    // The avatar is not stored on-chain, so changing only the avatar needs no
    // transaction.
    const fieldsChanged = nextUsername !== saved.username || nextToken !== saved.creatorToken;

    if (fieldsChanged) {
      const invalidToken = validateCreatorToken(creatorToken);
      if (invalidToken) {
        setTokenError(invalidToken);
        return;
      }
    }

    setSubmitting(true);
    setAvatarError(null);

    let nextAvatarUrl = avatarUrl;
    if (pendingAvatar) {
      try {
        nextAvatarUrl = await uploadAvatar(pendingAvatar);
        // Uploaded: a retry after a rejected transaction must not send it again.
        setAvatarUrl(nextAvatarUrl);
        setPendingAvatar(null);
      } catch (err) {
        setAvatarError(err instanceof Error ? err.message : "Could not upload the image.");
        setSubmitting(false);
        return;
      }
    }

    if (!fieldsChanged) {
      try {
        if (nextAvatarUrl) await saveAvatarUrl(address, nextAvatarUrl);
        router.back();
      } catch {
        setAvatarError("Could not save the image. Please try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    showPending();

    try {
      // #1591 — real, simulated XDR signed by the connected wallet. The screen
      // only advances once the chain has confirmed a hash.
      const txHash = await submitTx(`set_profile:${address}:${nextUsername}:${nextToken}`);
      showSuccess(txHash);
      setSaved({ username: nextUsername, creatorToken: nextToken });
      try {
        await saveConfirmedFields(address, network.id, {
          username: nextUsername,
          creatorToken: nextToken,
        });
        if (nextAvatarUrl) await saveAvatarUrl(address, nextAvatarUrl);
      } catch {
        // The transaction went through, so this must not look like a failed
        // edit: saving again now only retries the avatar.
        setAvatarError("Your profile was updated, but the image could not be saved.");
        return;
      }
      router.back();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update profile.";
      showError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>Edit Profile</Text>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Avatar</Text>
          <View style={styles.avatarRow}>
            {(pendingAvatar ?? avatarUrl) ? (
              <Image
                source={{ uri: (pendingAvatar ?? avatarUrl)! }}
                style={styles.avatar}
                accessibilityLabel="Your avatar"
              />
            ) : (
              <View style={styles.avatar} />
            )}
            <TouchableOpacity
              style={styles.avatarButton}
              onPress={handlePickAvatar}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Choose avatar image"
              accessibilityState={{ disabled: submitting }}
            >
              <Text style={styles.cancelText}>Choose image</Text>
            </TouchableOpacity>
          </View>
          {avatarError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {avatarError}
            </Text>
          ) : null}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Username</Text>
          <TextInput
            style={[styles.input, usernameError ? styles.inputError : null]}
            placeholder="e.g. satoshi_nakamoto"
            placeholderTextColor="#64748b"
            value={username}
            onChangeText={handleUsernameChange}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!submitting}
            accessibilityLabel="Username"
          />
          {usernameError ? <Text style={styles.errorText}>{usernameError}</Text> : null}
          <Text style={styles.hint}>3–32 characters: letters, numbers, or underscores.</Text>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Creator token address</Text>
          <TextInput
            style={[styles.input, tokenError ? styles.inputError : null]}
            placeholder="CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
            placeholderTextColor="#64748b"
            value={creatorToken}
            onChangeText={(value) => {
              setCreatorToken(value);
              setTokenError(null);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!submitting}
            accessibilityLabel="Creator token address"
          />
          {tokenError ? <Text style={styles.errorText}>{tokenError}</Text> : null}
          <Text style={styles.hint}>Stellar contract address for your creator token.</Text>
        </View>

        <TouchableOpacity
          style={[styles.submitButton, submitting && styles.submitButtonDisabled]}
          onPress={handleSubmit}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Save profile"
          accessibilityState={{ disabled: submitting, busy: submitting }}
        >
          {submitting ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.submitText}>Save changes</Text>
          )}
        </TouchableOpacity>

        {/* Deploy creator token CTA */}
        {!creatorToken && (
          <View style={styles.ctaBox}>
            <Text style={styles.ctaTitle}>Launch your creator token</Text>
            <Text style={styles.ctaBody}>
              Deploy a SEP-41 token and link it to your profile in one flow.
            </Text>
            <TouchableOpacity
              style={styles.ctaButton}
              onPress={() => {
                const webUrl = process.env.EXPO_PUBLIC_WEB_URL ?? "https://linkora.social";
                Linking.openURL(`${webUrl}/onboarding/creator`);
              }}
              accessibilityRole="link"
              accessibilityLabel="Launch creator token wizard"
            >
              <Text style={styles.ctaButtonText}>Deploy creator token</Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          style={styles.cancelButton}
          onPress={() => router.back()}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Cancel editing profile"
        >
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  scrollContent: {
    padding: 24,
  },
  heading: {
    fontSize: 24,
    fontWeight: "800",
    color: "#f1f5f9",
    marginBottom: 28,
  },
  fieldGroup: {
    marginBottom: 24,
  },
  avatarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#334155",
  },
  avatarButton: {
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  label: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  input: {
    backgroundColor: "#1e293b",
    borderRadius: 12,
    padding: 16,
    fontSize: 15,
    color: "#f1f5f9",
    borderWidth: 1,
    borderColor: "#334155",
  },
  inputError: {
    borderColor: "#f87171",
  },
  errorText: {
    color: "#f87171",
    fontSize: 12,
    marginTop: 6,
  },
  hint: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 6,
  },
  submitButton: {
    backgroundColor: "#6366f1",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 8,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  cancelButton: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  cancelText: {
    color: "#e2e8f0",
    fontWeight: "600",
    fontSize: 15,
  },
  ctaBox: {
    marginTop: 8,
    marginBottom: 16,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#4f46e5",
    backgroundColor: "#1e1b4b",
  },
  ctaTitle: {
    color: "#a5b4fc",
    fontWeight: "700",
    fontSize: 15,
    marginBottom: 4,
  },
  ctaBody: {
    color: "#94a3b8",
    fontSize: 13,
    marginBottom: 12,
  },
  ctaButton: {
    backgroundColor: "#4f46e5",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  ctaButtonText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 14,
  },
});
