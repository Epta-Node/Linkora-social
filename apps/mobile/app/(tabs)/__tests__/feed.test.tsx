/**
 * #1851 — infinite scroll + pull-to-refresh on the mobile feed.
 */
import React from "react";
import { FlatList, RefreshControl } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import type { UseFeedReturn } from "../../../hooks/useFeed";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));

jest.mock("../../../components/PostCard", () => {
  const { Text } = jest.requireActual("react-native");
  return {
    PostCard: ({ post }: { post: { id: string; content: string } }) => <Text>{post.content}</Text>,
  };
});

jest.mock("../../../utils/db", () => ({
  evictStaleCache: jest.fn(() => Promise.resolve()),
  FEED_CACHE_LIMIT: 200,
  FEED_STALE_THRESHOLD_MS: 5 * 60 * 1000,
}));

let mockNetwork = { isOffline: false };

jest.mock("../../../hooks/useNetwork", () => ({
  useNetwork: () => mockNetwork,
}));

jest.mock("../../../utils/analytics", () => ({
  trackPostViewed: jest.fn(),
}));

const mockLoadMore = jest.fn();
const mockRefresh = jest.fn();
const mockDismissRefreshError = jest.fn();
let mockFeed: Partial<UseFeedReturn> = {};

jest.mock("../../../hooks/useFeed", () => ({
  useFeed: () => ({
    posts: [],
    loading: false,
    refreshing: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    refreshError: null,
    hasMore: true,
    loadMore: mockLoadMore,
    refresh: mockRefresh,
    dismissRefreshError: mockDismissRefreshError,
    ...mockFeed,
  }),
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const FeedScreen = require("../feed").default as React.ComponentType;
/* eslint-enable @typescript-eslint/no-var-requires */

const posts = Array.from({ length: 10 }, (_, i) => ({
  id: String(i + 1),
  author: "GABC",
  username: "user",
  content: `post ${i + 1}`,
  tip_total: 0,
  timestamp: i + 1,
  like_count: 0,
  has_liked: false,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockFeed = { posts };
  mockNetwork = { isOffline: false };
});

describe("Feed screen (#1851)", () => {
  it("fetches the next page when the end of the list is reached", () => {
    render(<FeedScreen />);

    act(() => {
      screen.UNSAFE_getByType(FlatList).props.onEndReached({ distanceFromEnd: 0 });
    });
    expect(mockLoadMore).toHaveBeenCalledTimes(1);
  });

  it("does not request more posts at the end of the feed", () => {
    mockFeed = { posts, hasMore: false };
    render(<FeedScreen />);

    act(() => {
      screen.UNSAFE_getByType(FlatList).props.onEndReached({ distanceFromEnd: 0 });
    });
    expect(mockLoadMore).not.toHaveBeenCalled();
    expect(screen.getByTestId("feed-end")).toBeTruthy();
    expect(screen.getByText("You are all caught up")).toBeTruthy();
  });

  it("does not request more posts while a page is loading", () => {
    mockFeed = { posts, loadingMore: true };
    render(<FeedScreen />);

    act(() => {
      screen.UNSAFE_getByType(FlatList).props.onEndReached({ distanceFromEnd: 0 });
    });
    expect(mockLoadMore).not.toHaveBeenCalled();
  });

  it("shows a spinner at the bottom while the next page loads", () => {
    mockFeed = { posts, loadingMore: true };
    render(<FeedScreen />);

    expect(screen.getByTestId("feed-loading-more")).toBeTruthy();
    expect(screen.queryByTestId("feed-end")).toBeNull();
  });

  it("does not claim the feed is finished while more pages exist", () => {
    render(<FeedScreen />);
    expect(screen.queryByTestId("feed-end")).toBeNull();
    expect(screen.queryByTestId("feed-loading-more")).toBeNull();
  });

  it("offers a retry when the next page fails to load", () => {
    mockFeed = { posts, loadMoreError: "Could not load more posts." };
    render(<FeedScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Retry loading more posts" }));
    expect(mockLoadMore).toHaveBeenCalledTimes(1);
  });

  it("reloads the first page on pull-to-refresh", () => {
    mockFeed = { posts, refreshing: true };
    render(<FeedScreen />);

    const refreshControl = screen.UNSAFE_getByType(RefreshControl);
    expect(refreshControl.props.refreshing).toBe(true);
    act(() => {
      refreshControl.props.onRefresh();
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the pull-to-refresh spinner off while paginating", () => {
    mockFeed = { posts, loadingMore: true };
    render(<FeedScreen />);

    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  it("shows the offline banner without hiding cached posts", () => {
    mockNetwork = { isOffline: true };
    render(<FeedScreen />);

    expect(screen.getByTestId("feed-offline-banner")).toBeTruthy();
    expect(screen.getByText("Offline — showing cached content")).toBeTruthy();
    expect(screen.UNSAFE_getByType(FlatList)).toBeTruthy();
    expect(screen.getByText("post 1")).toBeTruthy();
  });

  it("shows a last-updated banner when cached data is stale", () => {
    mockFeed = { posts, lastUpdatedAt: Date.now() - 10 * 60 * 1000 };
    render(<FeedScreen />);

    expect(screen.getByTestId("feed-stale-banner")).toBeTruthy();
    expect(screen.getByText("Last updated 10 minutes ago")).toBeTruthy();
  });

  it("does not show a stale banner for a fresh sync", () => {
    mockFeed = { posts, lastUpdatedAt: Date.now() };
    render(<FeedScreen />);

    expect(screen.queryByTestId("feed-stale-banner")).toBeNull();
  });

  // ── pull-to-refresh failure (#2064) ──────────────────────────────────────

  it("shows a transient error banner when a refresh fails with cached posts visible", () => {
    mockFeed = {
      posts,
      refreshError: "Couldn't refresh. Showing cached content.",
      dismissRefreshError: mockDismissRefreshError,
    };
    render(<FeedScreen />);

    expect(screen.getByTestId("feed-refresh-error-banner")).toBeTruthy();
    expect(screen.getByText("Couldn't refresh. Showing cached content.")).toBeTruthy();
    // Cached posts must still be visible
    expect(screen.UNSAFE_getByType(FlatList)).toBeTruthy();
    expect(screen.getByText("post 1")).toBeTruthy();
  });

  it("dismisses the refresh-error banner when the user taps ✕", () => {
    mockFeed = {
      posts,
      refreshError: "Couldn't refresh. Showing cached content.",
      dismissRefreshError: mockDismissRefreshError,
    };
    render(<FeedScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Dismiss refresh error" }));
    expect(mockDismissRefreshError).toHaveBeenCalledTimes(1);
  });

  it("does not show the refresh-error banner when there is no error", () => {
    render(<FeedScreen />);
    expect(screen.queryByTestId("feed-refresh-error-banner")).toBeNull();
  });

  it("hides the refresh-error banner once refreshError is cleared", () => {
    mockFeed = { posts, refreshError: null };
    render(<FeedScreen />);
    expect(screen.queryByTestId("feed-refresh-error-banner")).toBeNull();
  });

  it("reads the banners before the feed and labels every action (#2072)", () => {
    mockNetwork = { isOffline: true };
    mockFeed = {
      posts,
      refreshError: "Couldn't refresh. Showing cached content.",
      loadMoreError: "Could not load more posts.",
    };
    render(<FeedScreen />);

    expect(screen.UNSAFE_root).toHaveNoA11yViolations();
    expect(screen.UNSAFE_root).toHaveFocusOrder([
      "Refresh the feed",
      "Dismiss refresh error",
      "Retry loading more posts",
    ]);
  });
});
