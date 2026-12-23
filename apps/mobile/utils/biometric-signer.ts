/**
 * Biometric check in front of transaction signing.
 *
 * The choice is stored in secure storage and read on every signing attempt, so
 * changing it in Settings applies to the next one without a restart.
 */

import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

import { getBiometricsEnabled, setBiometricsEnabled } from "./secureStorage";

/** Shows the system prompt, which also offers the device passcode. */
async function authenticate(promptMessage: string): Promise<boolean> {
  const result = await LocalAuthentication.authenticateAsync({ promptMessage });
  return result.success;
}

/**
 * Call before asking a wallet to sign. Resolves at once when the check is off,
 * and throws when it is on and the user is not verified.
 */
export async function authorizeSigning(): Promise<void> {
  if (!(await getBiometricsEnabled())) {
    return;
  }
  if (!(await authenticate("Confirm it's you to sign this transaction"))) {
    throw new Error("Biometric check failed. The transaction was not signed.");
  }
}

/**
 * Turns the check on or off. Both directions need a successful check, so
 * someone holding an unlocked phone cannot simply switch it off.
 *
 * @returns false when the user did not pass the check; nothing is changed.
 */
export async function changeBiometricsEnabled(enabled: boolean): Promise<boolean> {
  if (enabled && !(await LocalAuthentication.isEnrolledAsync())) {
    throw new Error("Set up fingerprint or face unlock on this device first.");
  }

  // With no screen lock left on the device there is nothing to check against,
  // and requiring one would lock the user out of signing for good.
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  if (level !== LocalAuthentication.SecurityLevel.NONE) {
    const message = enabled ? "Turn on biometric signing" : "Turn off biometric signing";
    if (!(await authenticate(message))) {
      return false;
    }
  }

  await setBiometricsEnabled(enabled);
  return true;
}

// Secure storage wrapper for wallet keys
export async function storeWalletKey(address: string, key: string): Promise<void> {
  await SecureStore.setItemAsync(`linkora:wallet-key:${address}`, key);
}

export async function retrieveWalletKey(address: string): Promise<string | null> {
  const key = await SecureStore.getItemAsync(`linkora:wallet-key:${address}`);
  return key ?? null;
}

export async function deleteWalletKey(address: string): Promise<void> {
  await SecureStore.deleteItemAsync(`linkora:wallet-key:${address}`);
}
