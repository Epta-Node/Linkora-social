import path from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

/**
 * Remote hosts the image optimizer may fetch from (#1748). Mirrors
 * `getOptimizableImageHosts()` in src/lib/responsiveImage.ts: the indexer
 * (which serves uploaded media) plus any `NEXT_PUBLIC_IMAGE_HOSTS` entries.
 * Images from other hosts are rendered `unoptimized` instead.
 */
const AVATAR_REMOTE_PATTERNS = [
  { protocol: "https", hostname: "effigy.im", pathname: "/a/**" },
];

function imageRemotePatterns() {
  const patterns = [...AVATAR_REMOTE_PATTERNS];
  for (const rawUrl of [
    process.env.NEXT_PUBLIC_INDEXER_API_URL,
    process.env.NEXT_PUBLIC_INDEXER_URL,
  ]) {
    if (!rawUrl) continue;
    try {
      const { protocol, hostname, port } = new URL(rawUrl);
      const cleanProtocol = protocol.replace(":", "");
      if (
        !patterns.some(
          (entry) =>
            entry.protocol === cleanProtocol &&
            entry.hostname === hostname &&
            (entry.port ?? "") === port
        )
      ) {
        patterns.push({ protocol: cleanProtocol, hostname, port });
      }
    } catch {
      // Relative or malformed URL: nothing to allow.
    }
  }
  for (const host of (process.env.NEXT_PUBLIC_IMAGE_HOSTS ?? "").split(",")) {
    const hostname = host.trim();
    if (hostname && !patterns.some((entry) => entry.hostname === hostname)) {
      patterns.push({ protocol: "https", hostname });
    }
  }
  return patterns;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["linkora-sdk", "@linkora/types"],
  images: {
    remotePatterns: imageRemotePatterns(),
    // Default and Save-Data qualities (see src/lib/responsiveImage.ts).
    qualities: [40, 75],
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  // #2057 — share links use /post/<id>, the form the mobile app opens as a
  // universal link; the web post page lives at /posts/<id>.
  async redirects() {
    return [{ source: "/post/:id", destination: "/posts/:id", permanent: false }];
  },
  webpack: (config) => {
    // Resolve linkora-sdk to its TypeScript source so Next.js can transpile it
    // directly instead of relying on a pre-built dist/ folder.
    config.resolve.alias["linkora-sdk"] = path.resolve(__dirname, "../../packages/sdk/src");
    // The SDK source uses ESM `.js` specifiers (which become `.ts` files here).
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
