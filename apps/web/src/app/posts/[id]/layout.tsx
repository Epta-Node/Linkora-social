import type { Metadata } from "next";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://linkora.social";

interface PostLayoutProps {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  const title = `Post #${id} | Linkora`;
  const description = `Read and discuss post #${id} on Linkora — decentralised social on Stellar.`;
  const postUrl = `${APP_URL}/posts/${id}`;

  return {
    title,
    description,
    alternates: {
      canonical: postUrl,
    },
    openGraph: {
      title,
      description,
      url: postUrl,
      siteName: "Linkora",
      type: "article",
      images: [
        {
          url: `${APP_URL}/og-post.png`,
          width: 1200,
          height: 630,
          alt: "Linkora — Decentralised Social on Stellar",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`${APP_URL}/og-post.png`],
    },
  };
}

export default function PostLayout({ children }: PostLayoutProps) {
  return <>{children}</>;
}
