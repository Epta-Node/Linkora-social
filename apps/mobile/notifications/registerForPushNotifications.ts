import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { isPushEnabled } from "./featureFlag";

const SECURE_STORE_PUSH_TOKEN_KEY = "linkora_push_token";
const SECURE_STORE_REGISTRATION_KEY = "linkora_push_registration";

/** Register again after this long, in case the server has dropped the token. */
const REGISTRATION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The last registration the server accepted. Survives app restarts. */
export interface PushRegistration {
  address: string;
  token: string;
  registeredAt: number;
}

export async function getPushRegistration(): Promise<PushRegistration | null> {
  try {
    const raw = await SecureStore.getItemAsync(SECURE_STORE_REGISTRATION_KEY);
    return raw ? (JSON.parse(raw) as PushRegistration) : null;
  } catch {
    // Unreadable state only costs one extra registration request.
    return null;
  }
}

async function registerTokenWithIndexer(address: string, token: string): Promise<void> {
  const indexerUrl = process.env.EXPO_PUBLIC_INDEXER_URL;
  if (!indexerUrl) {
    return;
  }

  const current = await getPushRegistration();
  if (
    current?.address === address &&
    current.token === token &&
    Date.now() - current.registeredAt < REGISTRATION_MAX_AGE_MS
  ) {
    return;
  }

  const response = await fetch(`${indexerUrl.replace(/\/$/, "")}/api/notifications/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ address, token, platform: Platform.OS }),
  });

  // Only an accepted registration is remembered, so a rejected one is retried
  // on the next launch.
  if (!response.ok) {
    throw new Error(`Push registration was rejected (${response.status})`);
  }

  const registration: PushRegistration = { address, token, registeredAt: Date.now() };
  await SecureStore.setItemAsync(SECURE_STORE_REGISTRATION_KEY, JSON.stringify(registration));
}

/** Asks for permission only when the system can still show its prompt. */
async function ensurePermission(): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === "granted") {
    return true;
  }
  if (existing.canAskAgain === false) {
    return false;
  }

  const requested = await Notifications.requestPermissionsAsync();
  return requested.status === "granted";
}

/**
 * Prompts for permission, reads this device's push token and registers it for
 * `address`. Does nothing at all while the feature flag is off.
 *
 * @returns the push token, or `null` when push is off, denied or unavailable.
 */
export async function registerForPushNotificationsAsync(
  address?: string | null
): Promise<string | null> {
  if (!isPushEnabled()) {
    return null;
  }

  let token: string | null = null;

  try {
    // Android 13+ shows no permission prompt until a channel exists.
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#FF231F7C",
      });
    }

    if (!(await ensurePermission())) {
      return null;
    }

    const expoToken = await Notifications.getExpoPushTokenAsync();
    token = expoToken.data;
    if (token) {
      await SecureStore.setItemAsync(SECURE_STORE_PUSH_TOKEN_KEY, token);
      if (address) {
        await registerTokenWithIndexer(address, token);
      }
    }
  } catch (error) {
    console.error("Error registering for push notifications", error);
  }

  return token;
}

export async function getStoredPushTokenAsync(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SECURE_STORE_PUSH_TOKEN_KEY);
  } catch (error) {
    console.error("Error retrieving push token from secure store", error);
    return null;
  }
}

export async function deregisterTokenFromIndexer(address: string): Promise<void> {
  if (!isPushEnabled()) {
    return;
  }

  const indexerUrl = process.env.EXPO_PUBLIC_INDEXER_URL;
  if (!indexerUrl || !address) {
    return;
  }

  // Deregistration is scoped to this device's own token, so signing out on
  // one device never removes push tokens belonging to the user's other
  // devices.
  const token = await getStoredPushTokenAsync();
  if (!token) {
    return;
  }

  try {
    // Forget the registration first: if the request below fails, signing in
    // again must still register this device.
    await SecureStore.deleteItemAsync(SECURE_STORE_REGISTRATION_KEY);
    await fetch(`${indexerUrl.replace(/\/$/, "")}/api/notifications/deregister`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ address, token }),
    });
  } catch (error) {
    console.error("Error deregistering push token with indexer", error);
  }
}
