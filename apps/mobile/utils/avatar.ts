import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import { resolveIndexerBaseUrl } from "./indexerConfig";

/** Avatars are shown small, so nothing is gained by sending more than this. */
export const AVATAR_SIZE = 512;
const AVATAR_QUALITY = 0.7;

export interface PickedImage {
  uri: string;
  width: number;
}

/** Opens the photo library. Resolves to null when the user cancels. */
export async function pickAvatar(): Promise<PickedImage | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, width: asset.width } : null;
}

/** Shrinks and re-encodes an image as JPEG. Returns the new local file. */
export async function compressAvatar(image: PickedImage): Promise<string> {
  const context = ImageManipulator.manipulate(image.uri);
  if (image.width > AVATAR_SIZE) {
    context.resize({ width: AVATAR_SIZE });
  }
  const rendered = await context.renderAsync();
  const { uri } = await rendered.saveAsync({ compress: AVATAR_QUALITY, format: SaveFormat.JPEG });
  return uri;
}

/** Uploads a compressed avatar and returns its public URL. */
export async function uploadAvatar(uri: string): Promise<string> {
  const baseUrl = await resolveIndexerBaseUrl();
  const form = new FormData();
  // React Native reads the file from this shape; it is not a DOM Blob.
  form.append("file", { uri, name: "avatar.jpg", type: "image/jpeg" } as unknown as Blob);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/posts/media`, { method: "POST", body: form });
  } catch {
    throw new Error("Could not upload the image. Check your connection and try again.");
  }

  if (response.status === 413) {
    throw new Error("That image is too large. Choose a smaller one.");
  }
  if (!response.ok) {
    throw new Error("The server could not save the image. Please try again.");
  }

  const { url } = (await response.json()) as { url: string };
  return new URL(url, `${baseUrl}/`).toString();
}
