import AsyncStorage from "@react-native-async-storage/async-storage";

import { resolveIndexerBaseUrl } from "./indexerConfig";

export interface Profile {
  address: string;
  username?: string | null;
  creatorToken?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
}

interface ConfirmedFields {
  username: string;
  creatorToken: string;
}

/**
 * The indexer needs a moment to pick up a confirmed transaction. Until then
 * the confirmed values win; afterwards the indexer is the only source, so an
 * edit made elsewhere is not hidden.
 */
const INDEXER_CATCH_UP_MS = 10 * 60 * 1000;

const confirmedKey = (address: string, network: string) =>
  `linkora.profile.confirmed.${network}.${address}`;
// The contract has no avatar field, so the URL is kept on this device, as the
// web app does.
const avatarKey = (address: string) => `linkora.profile.avatar.${address}`;

type Listener = (address: string) => void;
const listeners = new Set<Listener>();

/** Calls `listener` with the address whenever that profile is edited here. */
export function subscribeToProfile(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function saveConfirmedFields(
  address: string,
  network: string,
  fields: ConfirmedFields
): Promise<void> {
  await AsyncStorage.setItem(
    confirmedKey(address, network),
    JSON.stringify({ ...fields, confirmedAt: Date.now() })
  );
  listeners.forEach((listener) => listener(address));
}

export async function saveAvatarUrl(address: string, url: string): Promise<void> {
  await AsyncStorage.setItem(avatarKey(address), url);
  listeners.forEach((listener) => listener(address));
}

async function readConfirmedFields(
  address: string,
  network: string
): Promise<ConfirmedFields | null> {
  const raw = await AsyncStorage.getItem(confirmedKey(address, network));
  if (!raw) return null;
  const saved = JSON.parse(raw) as ConfirmedFields & { confirmedAt: number };
  if (Date.now() - saved.confirmedAt > INDEXER_CATCH_UP_MS) return null;
  return { username: saved.username, creatorToken: saved.creatorToken };
}

async function fetchIndexedFields(address: string): Promise<Partial<ConfirmedFields>> {
  const baseUrl = await resolveIndexerBaseUrl();
  const response = await fetch(`${baseUrl}/api/profiles/${encodeURIComponent(address)}`);
  // An address without a profile yet is normal, not an error.
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`Failed to load profile (${response.status})`);

  const row = (await response.json()) as { username?: string; creator_token?: string };
  return { username: row.username, creatorToken: row.creator_token };
}

export async function loadProfile(address: string, network: string): Promise<Profile> {
  const [confirmed, avatarUrl] = await Promise.all([
    readConfirmedFields(address, network),
    AsyncStorage.getItem(avatarKey(address)),
  ]);
  const fields = confirmed ?? (await fetchIndexedFields(address));

  return {
    address,
    username: fields.username ?? null,
    creatorToken: fields.creatorToken ?? null,
    avatarUrl,
  };
}
