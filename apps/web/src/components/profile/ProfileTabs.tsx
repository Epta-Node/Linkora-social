"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as nextNav from "next/navigation";
import type { IndexerPost } from "@/hooks/useProfile";
import { ResponsiveImage } from "@/components/ui/ResponsiveImage";
import { VerificationBadge, type VerificationLevel } from "@/components/VerificationBadge";
import { PostCardSkeleton } from "@/components/skeletons";
import { toast } from "@/lib/toast";

export type ProfileTab = "posts" | "followers" | "following";

export const PROFILE_TABS: ReadonlyArray<{ id: ProfileTab; label: string }> = [
  { id: "posts", label: "Posts" },
  { id: "followers", label: "Followers" },
  { id: "following", label: "Following" },
];

export function parseProfileTab(value: string | null | undefined): ProfileTab | null {
  if (value === "posts" || value === "followers" || value === "following") {
    return value;
  }
  return null;
}

export interface FollowTabUser {
  address: string;
  username: string;
  isVerified?: boolean;
  verificationLevel?: VerificationLevel | null;
}

interface FollowTabCache {
  status: "idle" | "loading" | "loaded" | "error";
  items: FollowTabUser[];
  hasMore: boolean;
  offset: number;
  loadingMore: boolean;
  error: string | null;
}

const FOLLOW_PAGE_SIZE = 20;

const INITIAL_TAB_CACHE: FollowTabCache = {
  status: "idle",
  items: [],
  hasMore: false,
  offset: 0,
  loadingMore: false,
  error: null,
};

function createInitialCaches(): Record<"followers" | "following", FollowTabCache> {
  return {
    followers: { ...INITIAL_TAB_CACHE },
    following: { ...INITIAL_TAB_CACHE },
  };
}

function blockieUrl(address: string): string {
  return `https://effigy.im/a/${address}.svg`;
}

function truncate(addr: string): string {
  return addr.length > 10 ? `${addr.slice(0, 5)}…${addr.slice(-4)}` : addr;
}

function normalizeFollowEntries(rawList: unknown): FollowTabUser[] {
  if (!Array.isArray(rawList)) return [];

  return rawList.flatMap((entry): FollowTabUser[] => {
    if (typeof entry === "string" && entry) {
      return [{ address: entry, username: `user_${entry.slice(0, 6)}` }];
    }
    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const addr = typeof record.address === "string" ? record.address : "";
      if (!addr) return [];
      const username =
        typeof record.username === "string" && record.username
          ? record.username
          : `user_${addr.slice(0, 6)}`;
      return [
        {
          address: addr,
          username,
          isVerified: typeof record.isVerified === "boolean" ? record.isVerified : undefined,
          verificationLevel:
            record.verificationLevel === "identity" ||
            record.verificationLevel === "creator" ||
            record.verificationLevel === "oracle"
              ? record.verificationLevel
              : undefined,
        },
      ];
    }
    return [];
  });
}

function readWindowTab(): ProfileTab | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  return parseProfileTab(params.get("tab"));
}

const hasNextNavigationHooks =
  typeof nextNav.useSearchParams === "function" &&
  typeof nextNav.useRouter === "function" &&
  typeof nextNav.usePathname === "function";

interface ProfileTabUrlBridgeProps {
  onUrlTabChange: (tab: ProfileTab) => void;
  syncUrlRef: React.MutableRefObject<((tab: ProfileTab) => void) | null>;
}

/**
 * Syncs the `?tab=` query parameter with Next.js App Router navigation inside a
 * `<Suspense>` boundary. Isolated so unit tests that partially mock
 * `next/navigation` (omitting `useSearchParams`) fall back gracefully to
 * `window.location` without breaking hooks rules.
 */
function ProfileTabUrlBridge({ onUrlTabChange, syncUrlRef }: ProfileTabUrlBridgeProps) {
  const searchParams = nextNav.useSearchParams();
  const router = nextNav.useRouter();
  const pathname = nextNav.usePathname();
  const rawTab = searchParams?.get("tab") ?? null;
  const lastSyncedTabRef = useRef<string | null>(null);

  useEffect(() => {
    const parsed = parseProfileTab(rawTab);
    if (parsed && lastSyncedTabRef.current !== rawTab) {
      lastSyncedTabRef.current = rawTab;
      onUrlTabChange(parsed);
    }
    // Only react to external URL param changes, not local clicks before router settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawTab]);

  useEffect(() => {
    syncUrlRef.current = (nextTab: ProfileTab) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      params.set("tab", nextTab);
      const query = params.toString();
      const href = pathname ? `${pathname}?${query}` : `?${query}`;
      lastSyncedTabRef.current = nextTab;
      router.replace(href, { scroll: false });
    };
    return () => {
      syncUrlRef.current = null;
    };
  }, [pathname, router, searchParams, syncUrlRef]);

  return null;
}

export interface ProfileTabsProps {
  address: string;
  posts: IndexerPost[];
  postsTotal: number;
  postsHasMore: boolean;
  onLoadMorePosts: () => void;
  followersCount: number;
  followingCount: number;
  renderPost: (post: IndexerPost) => React.ReactNode;
}

export function ProfileTabs({
  address,
  posts,
  postsTotal,
  postsHasMore,
  onLoadMorePosts,
  followersCount,
  followingCount,
  renderPost,
}: ProfileTabsProps) {
  const [activeTab, setActiveTab] = useState<ProfileTab>("posts");
  const [followCaches, setFollowCaches] = useState<
    Record<"followers" | "following", FollowTabCache>
  >(() => createInitialCaches());

  const syncUrlRef = useRef<((tab: ProfileTab) => void) | null>(null);
  const inFlightRef = useRef<Set<string>>(new Set());
  const postsSentinelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<ProfileTab, HTMLButtonElement | null>>({
    posts: null,
    followers: null,
    following: null,
  });

  // Reset cached follow-graph data when navigating to a different profile address.
  useEffect(() => {
    inFlightRef.current.clear();
    setFollowCaches(createInitialCaches());
  }, [address]);

  // Read initial `?tab=` and listen to browser history when Next navigation hooks are mocked out.
  useEffect(() => {
    if (hasNextNavigationHooks || typeof window === "undefined") return;
    const initial = readWindowTab();
    if (initial) setActiveTab(initial);
    const onPopState = () => {
      const next = readWindowTab();
      if (next) setActiveTab(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const handleSelectTab = useCallback((nextTab: ProfileTab) => {
    setActiveTab(nextTab);

    if (syncUrlRef.current) {
      syncUrlRef.current(nextTab);
    } else if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", nextTab);
      const nextUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  const fetchFollowTab = useCallback(
    async (tab: "followers" | "following", offset = 0, append = false) => {
      if (!address) return;
      const requestKey = `${address}:${tab}:${offset}`;
      if (inFlightRef.current.has(requestKey)) return;
      inFlightRef.current.add(requestKey);

      setFollowCaches((prev) => ({
        ...prev,
        [tab]: append
          ? { ...prev[tab], loadingMore: true, error: null }
          : { ...prev[tab], status: "loading", error: null },
      }));

      try {
        const res = await fetch(
          `/api/follows/${encodeURIComponent(address)}/${tab}?limit=${FOLLOW_PAGE_SIZE}&offset=${offset}`
        );
        if (!res.ok) {
          throw new Error(`Failed to load ${tab} (HTTP ${res.status})`);
        }
        const data = await res.json();
        const rawList = tab === "followers" ? data.followers : data.following;
        const nextItems = normalizeFollowEntries(rawList);
        const hasMore = Boolean(data.has_more);

        setFollowCaches((prev) => {
          const existing = prev[tab].items;
          const merged = append
            ? [
                ...existing,
                ...nextItems.filter(
                  (item) => !existing.some((curr) => curr.address === item.address)
                ),
              ]
            : nextItems;

          return {
            ...prev,
            [tab]: {
              status: "loaded",
              items: merged,
              hasMore,
              offset: offset + nextItems.length,
              loadingMore: false,
              error: null,
            },
          };
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : `Failed to load ${tab}`;
        setFollowCaches((prev) => ({
          ...prev,
          [tab]: {
            ...prev[tab],
            status: append ? prev[tab].status : "error",
            loadingMore: false,
            error: message,
          },
        }));
        toast.error({
          title: `Couldn't load ${tab}`,
          description: message,
          onRetry: () => {
            void fetchFollowTab(tab, offset, append);
          },
        });
      } finally {
        inFlightRef.current.delete(requestKey);
      }
    },
    [address]
  );

  // Lazy fetch on first view: only load a follow-graph tab when active and idle.
  useEffect(() => {
    if (activeTab !== "followers" && activeTab !== "following") return;
    if (followCaches[activeTab].status !== "idle") return;
    void fetchFollowTab(activeTab, 0, false);
  }, [activeTab, followCaches, fetchFollowTab]);

  // Infinite scroll for posts when the Posts tab is active.
  useEffect(() => {
    if (activeTab !== "posts" || !postsHasMore) return;
    const el = postsSentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onLoadMorePosts();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.unobserve(el);
  }, [activeTab, postsHasMore, onLoadMorePosts]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % PROFILE_TABS.length;
    else if (e.key === "ArrowLeft")
      nextIndex = (index - 1 + PROFILE_TABS.length) % PROFILE_TABS.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = PROFILE_TABS.length - 1;

    if (nextIndex === null) return;
    e.preventDefault();
    const nextTab = PROFILE_TABS[nextIndex].id;
    handleSelectTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const countForTab = (tab: ProfileTab): number => {
    if (tab === "posts") return postsTotal || posts.length;
    if (tab === "followers") return followersCount;
    return followingCount;
  };

  const renderFollowTabPanel = (tab: "followers" | "following") => {
    const cache = followCaches[tab];
    const isFollowers = tab === "followers";

    if (cache.status === "loading" || cache.status === "idle") {
      return (
        <div
          data-testid="profile-tab-loading"
          role="status"
          aria-live="polite"
          aria-label={`Loading ${tab}`}
          className="space-y-3"
        >
          <PostCardSkeleton />
          <PostCardSkeleton />
        </div>
      );
    }

    if (cache.status === "error") {
      return (
        <div
          role="alert"
          data-testid={`profile-tab-error-${tab}`}
          className="rounded-xl border border-[var(--color-error)] bg-[var(--color-error-light)] p-6 text-center text-sm text-[var(--color-error)]"
        >
          <p className="font-medium">{cache.error ?? `Failed to load ${tab}.`}</p>
          <button
            type="button"
            onClick={() => void fetchFollowTab(tab, 0, false)}
            className="mt-3 rounded-lg bg-[var(--color-error)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            Try again
          </button>
        </div>
      );
    }

    if (cache.items.length === 0) {
      return (
        <div
          data-testid={`profile-tab-empty-${tab}`}
          className="rounded-xl border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] px-4 py-12 text-center text-[var(--text-muted)]"
        >
          <p className="text-base font-semibold text-[var(--text-primary)]">
            {isFollowers ? "No followers yet." : "Not following anyone yet."}
          </p>
          <p className="mt-1 text-sm">
            {isFollowers
              ? "Accounts that follow this profile will appear here."
              : "Accounts followed by this profile will appear here."}
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <ul
          role="list"
          aria-label={isFollowers ? "Followers list" : "Following list"}
          className="space-y-3"
        >
          {cache.items.map((user) => (
            <li
              key={user.address}
              className="flex items-center gap-3 rounded-xl border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-4 transition-colors hover:border-[var(--accent-teal)]"
            >
              <ResponsiveImage
                src={blockieUrl(user.address)}
                alt={`${user.username}'s avatar`}
                width={40}
                height={40}
                sizes="40px"
                className="h-10 w-10 shrink-0 rounded-full border border-[var(--bg-tertiary)]"
              />
              <div className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <Link
                    href={`/profile/${user.address}`}
                    className="truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent-teal)]"
                  >
                    @{user.username}
                  </Link>
                  {user.isVerified && (
                    <VerificationBadge
                      level={user.verificationLevel ?? "identity"}
                      subject={`@${user.username}`}
                    />
                  )}
                </span>
                <span className="block truncate font-mono text-xs text-[var(--text-muted)]">
                  {truncate(user.address)}
                </span>
              </div>
              <Link
                href={`/profile/${user.address}`}
                className="rounded-lg border border-[var(--bg-tertiary)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
              >
                View
              </Link>
            </li>
          ))}
        </ul>

        {cache.error && (
          <div role="alert" className="text-center text-xs text-[var(--error)]">
            {cache.error}
          </div>
        )}

        {cache.hasMore && (
          <div className="pt-2 text-center">
            <button
              type="button"
              disabled={cache.loadingMore}
              onClick={() => void fetchFollowTab(tab, cache.offset, true)}
              className="rounded-lg border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            >
              {cache.loadingMore ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      {hasNextNavigationHooks && (
        <Suspense fallback={null}>
          <ProfileTabUrlBridge onUrlTabChange={setActiveTab} syncUrlRef={syncUrlRef} />
        </Suspense>
      )}

      {/* Tab bar */}
      <div
        role="tablist"
        aria-label="Profile sections"
        className="mb-4 flex gap-2 border-b border-[var(--bg-tertiary)]"
      >
        {PROFILE_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              id={`profile-tab-${tab.id}`}
              data-testid={`profile-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`profile-tabpanel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => handleSelectTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 pb-2.5 pt-1 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] ${
                selected
                  ? "border-[var(--accent-coral)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{tab.label}</span>
              <span className="rounded-full bg-[var(--bg-tertiary)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)]">
                {countForTab(tab.id)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab panels */}
      <div
        role="tabpanel"
        id={`profile-tabpanel-${activeTab}`}
        aria-labelledby={`profile-tab-${activeTab}`}
        data-testid={`profile-tabpanel-${activeTab}`}
      >
        {activeTab === "posts" ? (
          posts.length === 0 ? (
            <div
              data-testid="profile-tab-empty-posts"
              className="rounded-xl border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-4 py-12 text-center text-[var(--text-muted)]"
            >
              No posts yet.
            </div>
          ) : (
            <div className="space-y-4">
              {posts.map((post) => renderPost(post))}
              {postsHasMore && (
                <div
                  ref={postsSentinelRef}
                  className="py-4 text-center text-sm text-[var(--text-muted)]"
                  aria-hidden="true"
                >
                  Loading more…
                </div>
              )}
            </div>
          )
        ) : (
          renderFollowTabPanel(activeTab)
        )}
      </div>
    </div>
  );
}
