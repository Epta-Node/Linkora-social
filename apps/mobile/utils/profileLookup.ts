import { getIndexerBaseUrl } from "./indexerConfig";

interface ProfileRow {
  address?: unknown;
  username?: unknown;
}

/**
 * Finds the address behind a handle, for profile links that name one (#2066).
 *
 * The indexer looks profiles up by address only, so this goes through its
 * search, which lists an exact username first. Search also returns partial
 * matches, and those must never be opened in place of the linked profile.
 *
 * Returns null when nobody has the handle. Throws when the indexer could not
 * be asked, so the screen can offer a retry instead of "not found".
 */
export async function resolveProfileHandle(handle: string): Promise<string | null> {
  const name = handle.replace(/^@/, "");
  const query = new URLSearchParams({ q: name, limit: "20" });
  const res = await fetch(`${getIndexerBaseUrl()}/api/profiles/search?${query.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to look up profile handle (status ${res.status})`);
  }

  const data = (await res.json()) as { profiles?: unknown };
  const rows: ProfileRow[] = Array.isArray(data.profiles) ? data.profiles : [];
  const match =
    rows.find((row) => row.username === name) ??
    rows.find(
      (row) => typeof row.username === "string" && row.username.toLowerCase() === name.toLowerCase()
    );
  return typeof match?.address === "string" ? match.address : null;
}
