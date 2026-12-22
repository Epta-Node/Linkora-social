import { resolveIncomingLink } from "../utils/deepLinks";

/**
 * Entry point for every URL the OS opens the app with (#2066).
 *
 * Expo Router calls this for a cold start and for a link that arrives while the
 * app is running, before it navigates. Validating here means each link opens
 * exactly one screen, and a malformed one never reaches the router.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return resolveIncomingLink(path);
}
