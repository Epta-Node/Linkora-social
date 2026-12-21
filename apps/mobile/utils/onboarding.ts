import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * First-launch walkthrough state (#2075).
 *
 * The value is a version, not a boolean: when the slides change enough that
 * everyone should see them again, bump ONBOARDING_VERSION.
 */
export const ONBOARDING_STORAGE_KEY = "linkora.onboarding.completed";
export const ONBOARDING_VERSION = "1";

/** True once this version of the walkthrough was finished or skipped. */
export async function hasCompletedOnboarding(): Promise<boolean> {
  return (await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY)) === ONBOARDING_VERSION;
}

export async function markOnboardingComplete(): Promise<void> {
  await AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, ONBOARDING_VERSION);
}

/** Forgets completion, so the walkthrough shows on the next launch. */
export async function resetOnboarding(): Promise<void> {
  await AsyncStorage.removeItem(ONBOARDING_STORAGE_KEY);
}

/** Route of the walkthrough; `replay` returns to the previous screen when done. */
export function onboardingRoute(replay = false): string {
  return replay ? "/onboarding?replay=1" : "/onboarding";
}
