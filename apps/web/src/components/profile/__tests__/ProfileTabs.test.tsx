import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProfileTabs } from "../ProfileTabs";
import type { IndexerPost } from "@/hooks/useProfile";

const mockReplace = jest.fn();
let mockSearchParams = new URLSearchParams();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => "/profile/GALICE123",
  useSearchParams: () => mockSearchParams,
}));

const SAMPLE_POSTS: IndexerPost[] = [
  {
    id: "1",
    author: "GALICE123",
    deleted: false,
    tip_total: "250",
    like_count: "4",
    created_ledger: 1200,
    deleted_ledger: null,
  },
];

function renderTabs(overrides: Partial<React.ComponentProps<typeof ProfileTabs>> = {}) {
  return render(
    <ProfileTabs
      address="GALICE123"
      posts={SAMPLE_POSTS}
      postsTotal={1}
      postsHasMore={false}
      onLoadMorePosts={jest.fn()}
      followersCount={2}
      followingCount={1}
      renderPost={(post) => <div key={post.id}>Post #{post.id}</div>}
      {...overrides}
    />
  );
}

describe("ProfileTabs (#2049)", () => {
  const mockFetch = jest.fn();

  beforeEach(() => {
    mockSearchParams = new URLSearchParams();
    mockReplace.mockReset();
    mockFetch.mockReset();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it("renders Posts tab by default without eagerly fetching followers or following", () => {
    renderTabs();

    expect(screen.getByTestId("profile-tab-posts")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Post #1")).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("lazily fetches a tab on first view, updates URL query, and does not refetch on switch back", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        followers: [{ address: "GFOL1", username: "bob" }],
        has_more: false,
      }),
    });

    renderTabs();

    fireEvent.click(screen.getByTestId("profile-tab-followers"));
    expect(mockReplace).toHaveBeenCalledWith("/profile/GALICE123?tab=followers", { scroll: false });

    await waitFor(() => expect(screen.getByText("@bob")).toBeInTheDocument());
    expect(mockFetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("profile-tab-posts"));
    expect(mockReplace).toHaveBeenCalledWith("/profile/GALICE123?tab=posts", { scroll: false });
    expect(screen.getByText("Post #1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("profile-tab-followers"));
    expect(screen.getByText("@bob")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("deep-links directly to a tab from URL query params", async () => {
    mockSearchParams = new URLSearchParams("tab=following");
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        following: [{ address: "GFOLLOWEE1", username: "carol" }],
        has_more: false,
      }),
    });

    renderTabs();

    expect(screen.getByTestId("profile-tab-following")).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByText("@carol")).toBeInTheDocument());
  });

  it("renders empty states for empty posts, followers, and following tabs", async () => {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("/followers")
          ? { followers: [], has_more: false }
          : { following: [], has_more: false },
    }));

    renderTabs({ posts: [], postsTotal: 0, followersCount: 0, followingCount: 0 });
    expect(screen.getByTestId("profile-tab-empty-posts")).toHaveTextContent("No posts yet.");

    fireEvent.click(screen.getByTestId("profile-tab-followers"));
    await waitFor(() =>
      expect(screen.getByTestId("profile-tab-empty-followers")).toHaveTextContent("No followers yet.")
    );

    fireEvent.click(screen.getByTestId("profile-tab-following"));
    await waitFor(() =>
      expect(screen.getByTestId("profile-tab-empty-following")).toHaveTextContent(
        "Not following anyone yet."
      )
    );
  });

  it("shows loading and error/retry states when fetching a follow tab fails", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ followers: [{ address: "GFOL2", username: "dave" }], has_more: false }),
      });

    renderTabs();
    fireEvent.click(screen.getByTestId("profile-tab-followers"));

    const errorAlert = await screen.findByTestId("profile-tab-error-followers");
    expect(errorAlert).toHaveAttribute("role", "alert");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("@dave")).toBeInTheDocument());
  });
});
