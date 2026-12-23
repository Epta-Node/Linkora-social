/**
 * #2073 — render and interaction tests for the feed's post card.
 */
import React from "react";
import { PanGestureHandler, State } from "react-native-gesture-handler";
import {
  act,
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
} from "@testing-library/react-native";

const mockPush = jest.fn();
const mockLike = jest.fn();
const mockTip = jest.fn();
const mockRetry = jest.fn();
const mockReset = jest.fn();
let mockTipState: { pending: boolean; error: string | null; unconfirmed: boolean };
let mockLikeState: { liked: boolean; likeCount: number; pending: boolean };
let mockOffline = false;

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("../../hooks/useLike", () => ({ useLike: () => ({ ...mockLikeState, like: mockLike }) }));
jest.mock("../../hooks/useNetwork", () => ({ useNetwork: () => ({ isOffline: mockOffline }) }));
jest.mock("../../hooks/useWallet", () => ({
  useWallet: () => ({ address: "GTIPPER", connected: true }),
}));
jest.mock("../../hooks/useTip", () => ({
  useTip: () => ({
    ...mockTipState,
    status: "idle",
    result: null,
    estimateProtocolFee: () => 0,
    tip: mockTip,
    retry: mockRetry,
    reset: mockReset,
  }),
}));

import { PostCard, type Post } from "../PostCard";

const post: Post = {
  id: "7",
  author: "GAUTHOR0000000000000WXYZ",
  username: "alice",
  content: "hello linkora",
  tip_total: 3,
  timestamp: Math.floor(Date.now() / 1000) - 150,
  like_count: 2,
};

function swipe(translationX: number) {
  act(() => {
    screen.UNSAFE_getByType(PanGestureHandler).props.onHandlerStateChange({
      nativeEvent: { oldState: State.ACTIVE, translationX },
    });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTipState = { pending: false, error: null, unconfirmed: false };
  mockLikeState = { liked: false, likeCount: 2, pending: false };
  mockOffline = false;
});

describe("PostCard", () => {
  it("renders the author, content, age, likes and tips", () => {
    render(<PostCard post={post} />);

    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.getByText("GAUTHO...WXYZ")).toBeTruthy();
    expect(screen.getByText("hello linkora")).toBeTruthy();
    expect(screen.getByText("2m ago")).toBeTruthy();
    expect(screen.getByTestId("like-count-text")).toHaveTextContent("2");
    expect(screen.getByText("💰 3.00")).toBeTruthy();
  });

  it("hides an implausible timestamp instead of showing a wrong age", () => {
    render(<PostCard post={{ ...post, timestamp: 52_000_000 }} />);
    expect(screen.queryByText(/ago$/)).toBeNull();
  });

  it.each([
    ["pending", "⏳ Syncing"],
    ["failed", "⚠️ Failed"],
  ] as const)("shows the %s sync state", (sync_status, badge) => {
    render(<PostCard post={{ ...post, sync_status }} />);
    expect(screen.getByText(badge)).toBeTruthy();
  });

  it("renders a skeleton while loading", () => {
    render(<PostCard id="7" author="GA" content="" timestamp={0} isLoading />);
    expect(screen.getByTestId("post-skeleton", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText("hello linkora")).toBeNull();
  });

  it("opens the post and the author's profile", () => {
    render(<PostCard post={post} />);

    fireEvent.press(screen.getByText("hello linkora"));
    expect(mockPush).toHaveBeenLastCalledWith("/post/7");

    fireEvent.press(screen.getByRole("button", { name: "Open alice's profile" }));
    expect(mockPush).toHaveBeenLastCalledWith(`/profile/${post.author}`);
  });

  it("likes a post once", () => {
    render(<PostCard post={post} />);
    fireEvent.press(screen.getByRole("button", { name: /^Like post/ }));
    expect(mockLike).toHaveBeenCalledTimes(1);

    mockLikeState = { liked: true, likeCount: 3, pending: false };
    screen.rerender(<PostCard post={post} />);
    fireEvent.press(screen.getByRole("button", { name: /^Post already liked/ }));
    expect(mockLike).toHaveBeenCalledTimes(1);
  });

  it("disables likes and tips while offline", () => {
    mockOffline = true;
    render(<PostCard post={post} />);
    expect(screen.getByText("Unavailable while offline")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: /^Like post/ }));
    expect(mockLike).not.toHaveBeenCalled();

    swipe(-120);
    fireEvent.press(screen.getByRole("radio", { name: "Tip 1 XLM" }));
    fireEvent.press(screen.getByRole("button", { name: "Send 1 XLM tip" }));
    expect(mockTip).not.toHaveBeenCalled();
  });

  it("opens the tip panel on a left swipe and closes it on a right swipe", () => {
    render(<PostCard post={post} />);

    swipe(-20);
    expect(screen.queryByTestId("tip-panel")).toBeNull();
    swipe(-120);
    expect(screen.getByTestId("tip-panel")).toBeTruthy();
    swipe(120);
    expect(screen.queryByTestId("tip-panel")).toBeNull();
  });

  it("sends the chosen quick tip and closes the panel", async () => {
    mockTip.mockResolvedValue(true);
    render(<PostCard post={post} />);
    swipe(-120);

    // Nothing is sent before an amount is chosen.
    fireEvent.press(screen.getByRole("button", { name: "Send tip" }));
    expect(mockTip).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole("radio", { name: "Tip 5 XLM" }));
    fireEvent.press(screen.getByRole("button", { name: "Send 5 XLM tip" }));

    await waitForElementToBeRemoved(() => screen.queryByTestId("tip-panel"));
    expect(mockTip).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: "7",
        amount: 5,
        token: expect.objectContaining({ symbol: "XLM" }),
      })
    );
  });

  it("keeps the panel open with a retry when the tip fails", async () => {
    mockRetry.mockResolvedValue(true);
    render(<PostCard post={post} />);
    swipe(-120);

    mockTipState = { pending: false, error: "We couldn't send your tip.", unconfirmed: false };
    screen.rerender(<PostCard post={post} />);
    expect(screen.getByText("We couldn't send your tip.")).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Retry sending tip" }));
    await waitForElementToBeRemoved(() => screen.queryByTestId("tip-panel"));
    expect(mockRetry).toHaveBeenCalledTimes(1);
  });

  it("offers no way to resend an unconfirmed tip", () => {
    render(<PostCard post={post} />);
    swipe(-120);
    fireEvent.press(screen.getByRole("radio", { name: "Tip 1 XLM" }));

    mockTipState = { pending: false, error: "Couldn't confirm it.", unconfirmed: true };
    screen.rerender(<PostCard post={post} />);

    expect(screen.queryByRole("button", { name: "Retry sending tip" })).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Send 1 XLM tip" }));
    expect(mockTip).not.toHaveBeenCalled();
  });

  it("opens the tip sheet for a custom amount", () => {
    render(<PostCard post={post} />);
    swipe(-120);
    fireEvent.press(screen.getByRole("button", { name: "Enter a custom tip amount" }));

    expect(screen.getByTestId("tip-sheet")).toBeTruthy();
    expect(screen.getByText("Tipping @alice on post #7")).toBeTruthy();
  });
});
