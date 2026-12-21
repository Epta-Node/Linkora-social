/**
 * #2057 — the profile header copies an absolute profile link and confirms it
 * with a toast that dismisses itself.
 */
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ProfilePage from "../src/app/profile/[address]/page";
import { Toaster } from "../src/components/ui/Toaster";
import { resetToasts } from "../src/lib/toast";
import { SHARE_TOAST_DURATION_MS } from "../src/lib/share";

jest.mock("next/navigation", () => ({
  useParams: () => ({ address: "GABC1234" }),
}));

jest.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({
    state: {
      status: "success",
      data: {
        profile: {
          address: "GABC1234",
          username: "testuser",
          creator_token: "GXYZ5678",
          bio: "Hello from the chain",
        },
        followersCount: 10,
        followingCount: 5,
        isFollowing: false,
        posts: [
          {
            id: "1",
            author: "GABC1234",
            deleted: false,
            tip_total: "500",
            like_count: "3",
            created_ledger: 11000,
            deleted_ledger: null,
          },
        ],
        postsTotal: 1,
        postsHasMore: false,
        creatorTokenBalance: "100",
        totalTipsReceived: 500,
        isVerified: true,
        verificationLevel: "identity",
      },
    },
    refetch: jest.fn(),
    fetchMorePosts: jest.fn(),
  }),
}));

jest.mock("@/hooks/useWallet", () => ({
  useWallet: () => ({
    address: "GDEF5678",
    connected: true,
    network: "TESTNET",
  }),
}));

jest.mock("@/lib/optimisticStore", () => ({
  useOptimisticFollow: () => ({
    isFollowing: false,
    followersCount: 10,
    followingCount: 5,
  }),
  OptimisticStore: {
    setFollowState: jest.fn(),
    getFollowState: jest.fn(),
    clearFollowState: jest.fn(),
  },
}));

jest.mock("@/lib/LinkoraEventSubscriber", () => ({
  useLinkoraEvent: jest.fn(),
  useWatchAddress: jest.fn(),
  linkoraEventSubscriber: {
    on: jest.fn(() => jest.fn()),
    emit: jest.fn(),
    watch: jest.fn(),
    unwatch: jest.fn(),
    triggerMockEvent: jest.fn(),
  },
}));

// Mock the SDK import used inside the page for follow actions
jest.mock("linkora-sdk", () => ({
  LinkoraClient: jest.fn().mockImplementation(() => ({
    follow: jest.fn(() => "mock-xdr"),
    unfollow: jest.fn(() => "mock-xdr"),
    isBlocked: jest.fn().mockResolvedValue(false),
    blockUser: jest.fn().mockResolvedValue("mock-xdr"),
    unblockUser: jest.fn().mockResolvedValue("mock-xdr"),
  })),
}));

jest.mock("../../../packages/sdk/src/client", () => ({
  LinkoraClient: jest.fn().mockImplementation(() => ({
    follow: jest.fn(() => "mock-xdr"),
    unfollow: jest.fn(() => "mock-xdr"),
    isBlocked: jest.fn().mockResolvedValue(false),
    blockUser: jest.fn().mockResolvedValue("mock-xdr"),
    unblockUser: jest.fn().mockResolvedValue("mock-xdr"),
  })),
}));

jest.mock("@/hooks/useFollowMutation", () => ({
  useFollowMutation: () => ({
    state: { isFollowing: false, followersCount: 10, followingCount: 5 },
    toggle: jest.fn(),
    isPending: false,
  }),
}));

jest.mock("@/lib/tx", () => ({ buildSignAndSubmit: jest.fn() }));

describe("ProfilePage share link", () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(window.navigator, "clipboard");

  beforeEach(() => {
    resetToasts();
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
    if (originalClipboard) Object.defineProperty(window.navigator, "clipboard", originalClipboard);
    else delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
  });

  function renderPage() {
    return render(
      <>
        <ProfilePage />
        <Toaster />
      </>
    );
  }

  it("copies the absolute profile URL and shows a toast that auto-dismisses", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderPage();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy profile link" }));
    });

    const url = `${window.location.origin}/profile/GABC1234`;
    expect(writeText).toHaveBeenCalledWith(url);
    const toastEl = screen.getByTestId("toast-success");
    expect(toastEl).toHaveTextContent("Profile link copied");
    expect(toastEl).toHaveTextContent(url);

    act(() => {
      jest.advanceTimersByTime(SHARE_TOAST_DURATION_MS);
    });
    expect(screen.queryByTestId("toast-success")).not.toBeInTheDocument();
  });

  it("falls back to execCommand when the clipboard API is unavailable", async () => {
    Object.defineProperty(window.navigator, "clipboard", { value: undefined, configurable: true });
    let copied = "";
    document.execCommand = jest.fn(() => {
      copied = document.querySelector("textarea")?.value ?? "";
      return true;
    });
    renderPage();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy profile link" }));
    });

    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(copied).toBe(`${window.location.origin}/profile/GABC1234`);
    expect(screen.getByTestId("toast-success")).toHaveTextContent("Profile link copied");
  });
});
