/**
 * #2072 — labels and focus order on the feed's post card.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

jest.mock("../../hooks/useLike", () => ({
  useLike: () => ({ liked: false, likeCount: 2, pending: false, like: jest.fn() }),
}));
jest.mock("../../hooks/useNetwork", () => ({ useNetwork: () => ({ isOffline: false }) }));
jest.mock("../../hooks/useWallet", () => ({
  useWallet: () => ({ address: "GTIPPER", connected: true }),
}));
jest.mock("../../hooks/useTip", () => {
  const reset = jest.fn();
  return {
    useTip: () => ({
      pending: false,
      status: "idle",
      error: null,
      unconfirmed: false,
      tip: jest.fn(),
      retry: jest.fn(),
      reset,
    }),
  };
});

import { PostCard } from "../PostCard";

const post = {
  id: "7",
  author: "GAUTHOR0000000000000000",
  username: "alice",
  content: "hello",
  tip_total: 3,
  timestamp: 1_700_000_000,
  like_count: 2,
};

describe("PostCard accessibility", () => {
  it("reaches author, post, like and tip in reading order", () => {
    render(<PostCard post={post} />);

    expect(screen.UNSAFE_root).toHaveNoA11yViolations();
    expect(screen.UNSAFE_root).toHaveFocusOrder([
      "Open alice's profile",
      "Open post by alice: hello",
      "Like post, currently 2 likes",
      "Tip post, 3.00 XLM received",
    ]);
  });

  it("opens the tip panel without a swipe and moves focus out of the card", () => {
    render(<PostCard post={post} />);
    fireEvent.press(screen.getByRole("button", { name: "Tip post, 3.00 XLM received" }));

    expect(screen.UNSAFE_root).toHaveNoA11yViolations();
    expect(screen.UNSAFE_root).toHaveFocusOrder([
      "Close tip options",
      "Tip 0.1 XLM",
      "Tip 1 XLM",
      "Tip 5 XLM",
      "Enter a custom tip amount",
      "Send tip",
    ]);
  });
});
