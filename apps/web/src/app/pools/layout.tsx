import type { Metadata } from "next";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://linkora.social";

export const metadata: Metadata = {
  title: "Community Pools | Linkora",
  description:
    "Browse and manage Linkora community pools — M-of-N multisig treasury pools governed by admin sets on the Stellar network.",
  alternates: {
    canonical: `${APP_URL}/pools`,
  },
  openGraph: {
    title: "Community Pools | Linkora",
    description:
      "Browse and manage Linkora community pools — M-of-N multisig treasury pools governed by admin sets on the Stellar network.",
    url: `${APP_URL}/pools`,
    siteName: "Linkora",
    type: "website",
    images: [
      {
        url: `${APP_URL}/og-pools.png`,
        width: 1200,
        height: 630,
        alt: "Linkora Community Pools",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Community Pools | Linkora",
    description: "Browse community pools on Linkora — governed multisig treasuries on Stellar.",
    images: [`${APP_URL}/og-pools.png`],
  },
};

export default function PoolsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
