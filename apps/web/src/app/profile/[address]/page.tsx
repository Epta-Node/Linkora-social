"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useProfile, type IndexerPost } from "@/hooks/useProfile";
import { useWallet } from "@/hooks/useWallet";
import { useFollowMutation } from "@/hooks/useFollowMutation";
import {
  useLinkoraEvent,
  useWatchAddress,
  type FollowEventData,
  type TipEventData,
} from "@/lib/LinkoraEventSubscriber";
import { FollowDrawer } from "@/components/profile/FollowDrawer";
import { CreatorTokenPanel } from "@/components/profile/CreatorTokenPanel";
import { VerificationBadge } from "@/components/VerificationBadge";
import { ResponsiveImage } from "@/components/ui/ResponsiveImage";
import { EmptyState } from "@/components/ui/EmptyState";
import { ProfileHeaderSkeleton } from "@/components/skeletons";
import {
  TransactionBuilder,
  BASE_FEE,
  Contract,
  Address,
  rpc as StellarRpc,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/freighter-api";
import { LinkoraClient } from "linkora-sdk";
import { buildSignAndSubmit } from "@/lib/tx";
import { addToBlockedList, removeFromBlockedList } from "@/lib/blockedStore";
import { getProfileAvatar, getProfileCover } from "@/lib/profileMedia";
import { trackProfileViewed } from "@/lib/gtag";
import { copyLinkWithToast, getProfileUrl } from "@/lib/share";
import { WEB_STRINGS } from "@/content/strings";

const CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID || "CDUMMY";
const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";

/* ────────────────────────────────────────────────────────────────────────── */
/*  Helpers                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

/** Deterministic blockie URL (Effigy service, returns Ethereum-style identicons). */
const blockieUrl = (address: string) => `https://effigy.im/a/${address}.svg`;

/** Truncate an address to first 5 and last 4 characters. */
const truncate = (addr: string) =>
  addr.length > 10 ? `${addr.slice(0, 5)}…${addr.slice(-4)}` : addr;

/** Close time per ledger. */
const SECONDS_PER_LEDGER = 5;

/**
 * Relative time label from a ledger number (≈5 s / ledger).
 *
 * When the current ledger is not known (e.g. the indexer did not report it),
 * we fall back to displaying the ledger number itself.
 */
export const ledgerToRelative = (ledger: number, currentLedger?: number): string => {
  if (!currentLedger || !ledger || ledger >= currentLedger) {
    return currentLedger ? "just now" : `Ledger #${ledger}`;
  }

  const seconds = (currentLedger - ledger) * SECONDS_PER_LEDGER;

  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 60 * 60) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 60 * 60 * 24) return `${Math.floor(seconds / (60 * 60))}h ago`;
  return `${Math.floor(seconds / (60 * 60 * 24))}d ago`;
};

/* ────────────────────────────────────────────────────────────────────────── */
/*  Page component                                                           */
/* ────────────────────────────────────────────────────────────────────────── */

export default function ProfilePage() {
  const params = useParams();
  const address = params?.address as string;
  const { address: currentUserAddress } = useWallet();
  const { state, refetch, fetchMorePosts } = useProfile(address, currentUserAddress);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerType, setDrawerType] = useState<"followers" | "following">("followers");
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Uploaded profile images are stored locally until the on-chain profile
  // model carries them (see ProfileImageUploader / profileMedia).
  useEffect(() => {
    if (!address) return;
    setAvatarUrl(getProfileAvatar(address));
    setCoverUrl(getProfileCover(address));
  }, [address]);

  /* ── Optimistic follow state ────────────────────────────────────────── */

  // Optimistic follow: the button and follower count flip on click, the
  // Stellar transaction runs in the background, and a failure rolls both back
  // with a descriptive toast.
  const followMutation = useFollowMutation({
    follower: currentUserAddress,
    followee: address,
    initialIsFollowing: state.status === "success" ? state.data.isFollowing : false,
    initialFollowersCount: state.status === "success" ? state.data.followersCount : 0,
    initialFollowingCount: state.status === "success" ? state.data.followingCount : 0,
    onConfirmed: () => {
      // Chain now agrees with the optimistic value; refresh indexer truth.
      void refetch();
    },
  });
  const followState = followMutation.state;

  /* ── Live event subscriptions ───────────────────────────────────────── */

  useWatchAddress(address);

  useLinkoraEvent<FollowEventData>("FollowEvent", (event) => {
    if (event.followee === address) {
      refetch();
    }
  });

  useLinkoraEvent<FollowEventData>("UnfollowEvent", (event) => {
    if (event.followee === address) {
      refetch();
    }
  });

  useLinkoraEvent<TipEventData>("TipEvent", () => {
    refetch();
  });

  /* ── Track profile view ──────────────────────────────────────────────── */

  useEffect(() => {
    if (state.status === "success") {
      trackProfileViewed({
        profileAddress: address,
        isSelf: currentUserAddress === address,
      });
    }
  }, [state.status, address, currentUserAddress]);

  /* ── Check if blocked ──────────────────────────────────────────────── */

  useEffect(() => {
    if (!currentUserAddress || currentUserAddress === address) {
      setIsBlocked(false);
      return;
    }
    const client = new LinkoraClient({
      contractId: process.env.NEXT_PUBLIC_CONTRACT_ID || "CDUMMY",
      rpcUrl: process.env.NEXT_PUBLIC_RPC_URL || "https://soroban-testnet.stellar.org",
    });
    client
      .isBlocked(currentUserAddress, address)
      .then(setIsBlocked)
      .catch(() => setIsBlocked(false));
  }, [currentUserAddress, address]);

  /* ── Block / Unblock ──────────────────────────────────────────────── */

  const handleBlockToggle = useCallback(async () => {
    if (!currentUserAddress) return;
    setBlocking(true);
    try {
      await buildSignAndSubmit(
        isBlocked ? "unblock_user" : "block_user",
        [Address.fromString(currentUserAddress).toScVal(), Address.fromString(address).toScVal()],
        currentUserAddress,
        {
          contractId: CONTRACT_ID,
          rpcUrl: RPC_URL,
          networkPassphrase: NETWORK_PASSPHRASE,
        }
      );
      setIsBlocked((prev) => !prev);
      // Keep the shared blocked list (/settings) in sync so unblocking or
      // blocking from a profile card is reflected immediately everywhere.
      if (isBlocked) {
        removeFromBlockedList(address);
      } else {
        addToBlockedList(address);
      }
      setMenuOpen(false);
    } catch (error) {
      console.error("Block/unblock failed:", error);
      alert(`Failed to ${isBlocked ? "unblock" : "block"} user. Please try again.`);
    } finally {
      setBlocking(false);
    }
  }, [currentUserAddress, address, isBlocked]);

  /* ── Close overflow menu on outside click ─────────────────────────── */

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  /* ── Copy address ───────────────────────────────────────────────────── */

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(address);
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 1500);
  }, [address]);

  /* ── Copy profile link (#2057) ──────────────────────────────────────── */

  const handleCopyProfileLink = useCallback(async () => {
    await copyLinkWithToast(getProfileUrl(address), "Profile link");
  }, [address]);

  /* ── Drawer helpers ─────────────────────────────────────────────────── */

  const openDrawer = useCallback((type: "followers" | "following") => {
    setDrawerType(type);
    setDrawerOpen(true);
  }, []);

  /* ── Infinite scroll sentinel ───────────────────────────────────────── */

  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== "success" || !state.data.postsHasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          fetchMorePosts();
        }
      },
      { rootMargin: "200px" }
    );

    const el = sentinelRef.current;
    if (el) observer.observe(el);
    return () => {
      if (el) observer.unobserve(el);
    };
  }, [state, fetchMorePosts]);

  /* ────────────────────────────────────────────────────────────────────── */
  /*  Renders                                                               */
  /* ────────────────────────────────────────────────────────────────────── */

  if (state.status === "loading") {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
        <div className="mx-auto max-w-4xl p-4 md:p-8">
          <ProfileHeaderSkeleton />
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div
        className="flex h-screen items-center justify-center bg-[var(--bg-primary)] text-[var(--error)]"
        role="alert"
      >
        {WEB_STRINGS.profile.failedToLoadPrefix}{state.error.message}
      </div>
    );
  }

  if (state.status === "not-found") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-primary)] px-4">
        <EmptyState
          variant="profile"
          title={WEB_STRINGS.profile.notFound}
          description="We could not locate an on-chain profile for this Stellar address."
          primaryAction={{ label: "Explore Feed", href: "/feed" }}
          secondaryAction={{ label: "Search Profiles", href: "/search?tab=profiles" }}
        />
      </div>
    );
  }

  const { profile, posts, postsHasMore, creatorTokenBalance, totalTipsReceived } = state.data;
  const { isVerified, verificationLevel } = state.data;
  const isSelf = currentUserAddress === address;

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <div className="max-w-4xl mx-auto p-4 md:p-8">
        {coverUrl && (
          <div className="relative mb-4 h-40 overflow-hidden rounded-2xl border border-[var(--bg-tertiary)] md:h-56">
            <ResponsiveImage
              src={coverUrl}
              alt={`${profile.username}'s cover image`}
              fill
              priority
              sizes="(min-width: 896px) 832px, 100vw"
              className="object-cover"
              id="profile-cover"
            />
          </div>
        )}

        {/* ── Profile header ───────────────────────────────────────────── */}
        <section
          id="profile-header"
          aria-label={WEB_STRINGS.profile.profileHeaderAria}
          className="flex flex-col md:flex-row items-start md:items-center gap-4 md:gap-6 bg-[var(--bg-secondary)] p-4 md:p-6 rounded-2xl border border-[var(--bg-tertiary)]"
        >
          {/* Avatar */}
          <ResponsiveImage
            src={avatarUrl ?? blockieUrl(address)}
            alt={WEB_STRINGS.profile.avatarAlt(profile.username)}
            width={96}
            height={96}
            priority
            sizes="96px"
            className="w-24 h-24 rounded-full border-4 border-[var(--bg-primary)] object-cover"
            id="profile-avatar"
          />

          {/* Name / address / bio */}
          <div className="flex-1 min-w-0">
            <h1
              id="profile-username"
              className="flex items-center gap-2 text-3xl font-bold truncate"
            >
              <span className="truncate">{profile.username}</span>
              {isVerified && (
                <VerificationBadge
                  level={verificationLevel ?? "identity"}
                  subject={profile.username}
                />
              )}
            </h1>

            <p className="text-[var(--text-muted)] font-mono text-sm mt-1 flex items-center gap-2">
              <span id="profile-address">{truncate(address)}</span>
              <button
                onClick={handleCopy}
                aria-label={WEB_STRINGS.profile.copyAddressAria}
                className="hover:text-[var(--accent-teal)] transition-colors"
                id="copy-address-btn"
              >
                {copyFeedback ? WEB_STRINGS.profile.copied : WEB_STRINGS.profile.copy}
              </button>
              <button
                type="button"
                onClick={handleCopyProfileLink}
                aria-label="Copy profile link"
                className="hover:text-[var(--accent-teal)] transition-colors"
                id="copy-profile-link-btn"
              >
                🔗 Copy link
              </button>
            </p>

            {/* Follower / following counts */}
            <div className="flex gap-6 mt-4">
              <Link
                href={`/profile/${address}/followers`}
                className="hover:text-[var(--accent-teal)] transition-colors"
                aria-label={WEB_STRINGS.profile.viewFollowersAria(followState.followersCount)}
                id="followers-btn"
              >
                <span className="font-bold" id="followers-count">
                  {followState.followersCount}
                </span>{" "}
                <span className="text-[var(--text-muted)]">{WEB_STRINGS.profile.followersLabel}</span>
              </Link>

              <Link
                href={`/profile/${address}/following`}
                className="hover:text-[var(--accent-teal)] transition-colors"
                aria-label={WEB_STRINGS.profile.viewFollowingAria(followState.followingCount)}
                id="following-btn"
              >
                <span className="font-bold" id="following-count">
                  {followState.followingCount}
                </span>{" "}
                <span className="text-[var(--text-muted)]">{WEB_STRINGS.profile.followingLabel}</span>
              </Link>
            </div>
          </div>

          {/* Follow / Unfollow + Overflow menu */}
          <div
            className="mt-4 md:mt-0 w-full md:w-auto shrink-0 flex flex-wrap items-center gap-2"
            aria-live="polite"
          >
            {!isSelf && currentUserAddress && (
              <>
                <button
                  onClick={() => followMutation.toggle()}
                  disabled={followMutation.isPending}
                  aria-busy={followMutation.isPending}
                  id="follow-btn"
                  className={`w-full sm:w-auto px-6 py-2 rounded-full font-bold transition-all disabled:cursor-wait ${
                    followState.isFollowing
                      ? "bg-transparent border border-[var(--text-muted)] text-[var(--text-primary)] hover:bg-[var(--error)] hover:border-[var(--error)] hover:text-white"
                      : "bg-[var(--accent-coral)] text-white hover:opacity-90"
                  }`}
                  aria-label={
                    followState.isFollowing
                      ? `Unfollow ${profile.username}`
                      : `Follow ${profile.username}`
                  }
                >
                  {followState.isFollowing ? "Following" : "Follow"}
                  {followMutation.isPending && (
                    <span className="ml-2 text-xs font-normal opacity-80">…</span>
                  )}
                </button>

                {/* Overflow menu trigger */}
                <div ref={menuRef} className="relative">
                  <button
                    onClick={() => setMenuOpen((prev) => !prev)}
                    className="flex items-center justify-center w-10 h-10 rounded-full hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    aria-label="More actions"
                    aria-expanded={menuOpen}
                  >
                    <svg
                      className="w-5 h-5"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 6.75a.75.75 0 110-1.5.75.75 0 010 1.5zM12 12.75a.75.75 0 110-1.5.75.75 0 010 1.5zM12 18.75a.75.75 0 110-1.5.75.75 0 010 1.5z"
                      />
                    </svg>
                  </button>

                  {/* Dropdown menu */}
                  {menuOpen && (
                    <div className="absolute right-0 top-full mt-2 z-50 min-w-[180px] rounded-xl border border-[var(--border)] bg-[var(--muted)] p-1.5 shadow-2xl">
                      <button
                        onClick={handleBlockToggle}
                        disabled={blocking}
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition-colors disabled:opacity-50"
                      >
                        {blocking ? (
                          <span className="animate-pulse">Processing...</span>
                        ) : isBlocked ? (
                          <>
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth={1.5}
                              stroke="currentColor"
                              aria-hidden="true"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
                              />
                            </svg>
                            Unblock @{profile.username}
                          </>
                        ) : (
                          <>
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth={1.5}
                              stroke="currentColor"
                              aria-hidden="true"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"
                              />
                            </svg>
                            Block @{profile.username}
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        {/* ── Content grid ─────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8 mt-6 md:mt-8">
          {/* Posts feed */}
          <section className="md:col-span-2" aria-label="User posts" id="posts-section">
            <div className="border-b border-[var(--bg-tertiary)] mb-4">
              <h2 className="text-xl font-semibold pb-2 border-b-2 border-[var(--accent-coral)] inline-block">
                Posts
              </h2>
            </div>

            {posts.length === 0 ? (
              <EmptyState
                variant="profile"
                headingLevel={3}
                title="No posts yet."
                description={
                  isSelf
                    ? "You haven't published any posts yet. Share an update with the community."
                    : "This creator hasn't published any posts yet. Check back soon or explore the feed."
                }
                primaryAction={{ label: "Explore Feed", href: "/feed" }}
                secondaryAction={{ label: "Discover Creators", href: "/explore" }}
              />
            ) : (
              <div className="space-y-4">
                {posts.map((post) => (
                  <PostCard key={post.id} post={post} />
                ))}

                {/* Infinite-scroll sentinel */}
                {postsHasMore && (
                  <div
                    ref={sentinelRef}
                    className="text-center text-sm text-[var(--text-muted)] py-4"
                    aria-hidden="true"
                  >
                    Loading more…
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Sidebar */}
          <aside className="space-y-6" aria-label="Profile sidebar">
            <CreatorTokenPanel
              tokenAddress={profile.creator_token || null}
              balance={creatorTokenBalance}
              totalTipsReceived={totalTipsReceived}
            />
          </aside>
        </div>
      </div>

      {/* Follow drawer */}
      <FollowDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        type={drawerType}
        address={address}
      />
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Post card sub-component                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

function PostCard({ post }: { post: IndexerPost }) {
  return (
    <article
      className="bg-[var(--bg-secondary)] p-4 rounded-xl border border-[var(--bg-tertiary)]"
      aria-label={`Post ${post.id}`}
    >
      <div className="flex items-center gap-3 mb-3">
        <ResponsiveImage
          src={blockieUrl(post.author)}
          alt=""
          width={32}
          height={32}
          sizes="32px"
          className="w-8 h-8 rounded-full"
        />
        <span className="font-mono text-sm text-[var(--text-muted)]">{truncate(post.author)}</span>
        <span className="text-xs text-[var(--text-muted)] ml-auto">
          {ledgerToRelative(post.created_ledger)}
        </span>
      </div>

      <div className="flex items-center gap-4 text-sm text-[var(--text-muted)] mt-3 pt-3 border-t border-[var(--bg-tertiary)]">
        <span aria-label={`${post.like_count} likes`}>❤️ {post.like_count}</span>
        <span aria-label={`${post.tip_total} tips`}>
          💰 {Number(post.tip_total).toLocaleString()}
        </span>
      </div>
    </article>
  );
}
