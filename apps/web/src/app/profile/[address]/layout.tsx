import type { Metadata } from "next";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://linkora.social";

interface ProfileLayoutProps {
  children: React.ReactNode;
  params: Promise<{ address: string }>;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ address: string }>;
}): Promise<Metadata> {
  const { address } = await params;

  const truncated =
    address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;

  const title = `${truncated} | Linkora`;
  const description = `View ${truncated}'s profile, posts, followers and tips on Linkora — decentralised social on Stellar.`;
  const profileUrl = `${APP_URL}/profile/${address}`;
  const avatarUrl = `https://effigy.im/a/${address}.svg`;

  return {
    title,
    description,
    alternates: {
      canonical: profileUrl,
    },
    openGraph: {
      title,
      description,
      url: profileUrl,
      siteName: "Linkora",
      type: "profile",
      images: [
        {
          url: avatarUrl,
          width: 256,
          height: 256,
          alt: `${truncated}'s avatar on Linkora`,
        },
      ],
    },
    twitter: {
      card: "summary",
      title,
      description,
      images: [avatarUrl],
    },
  };
}

export default function ProfileAddressLayout({ children }: ProfileLayoutProps) {
  return <>{children}</>;
}
