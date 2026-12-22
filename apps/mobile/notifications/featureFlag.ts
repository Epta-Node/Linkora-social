/**
 * Push notifications stay off until the notification relay is ready (#2067).
 *
 * The variable is read as a literal `process.env.EXPO_PUBLIC_*` member because
 * Expo only inlines that form into the bundle.
 */
export function isPushEnabled(): boolean {
  return process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS === "1";
}
