/**
 * Centralized UI copy for web surfaces touched by issue #2147.
 * Keep values stable to avoid changing rendered output.
 */
export const WEB_STRINGS = {
  feed: {
    pausedBanner: "Linkora is temporarily paused. Writes are disabled until the protocol resumes.",
    emptyTitle: "No posts yet",
    emptyText: "Be the first to share something!",
    liking: "Liking...",
    liked: "Liked",
    like: "Like",
  },
  profile: {
    notFound: "Profile not found",
    failedToLoadPrefix: "Failed to load profile: ",
    profileHeaderAria: "Profile header",
    avatarAlt: (username: string) => `${username}'s avatar`,
    copyAddressAria: "Copy address to clipboard",
    copied: "✓ Copied",
    copy: "📋 Copy",
    viewFollowersAria: (count: number) => `View ${count} followers`,
    followersLabel: "Followers",
    viewFollowingAria: (count: number) => `View ${count} following`,
    followingLabel: "Following",
  },
} as const;
