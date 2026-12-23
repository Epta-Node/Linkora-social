import type { Metadata } from "next";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://linkora.social";

export const metadata: Metadata = {
  title: "Feed | Linkora",
  description:
    "Your personalised Linkora feed — discover posts from the community and the accounts you follow on Stellar.",
  alternates: {
    canonical: `${APP_URL}/feed`,
  },
  openGraph: {
    title: "Feed | Linkora",
    description:
      "Your personalised Linkora feed — discover posts from the community and the accounts you follow on Stellar.",
    url: `${APP_URL}/feed`,
    siteName: "Linkora",
    type: "website",
    images: [
      {
        url: `${APP_URL}/og-feed.png`,
        width: 1200,
        height: 630,
        alt: "Linkora — Decentralised Social on Stellar",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Feed | Linkora",
    description: "Discover posts from the Linkora community on Stellar.",
    images: [`${APP_URL}/og-feed.png`],
  },
};

export default function FeedLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
