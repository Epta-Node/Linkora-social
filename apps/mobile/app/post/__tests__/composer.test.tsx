/**
 * #2072 — labels and focus order on the post composer.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

let mockWallet: { address: string | null; connected: boolean };

jest.mock("../../../hooks/useWallet", () => ({ useWallet: () => mockWallet }));
jest.mock("../../../hooks/useProfile", () => ({ useProfile: () => ({ profile: null }) }));
jest.mock("../../../hooks/useNetwork", () => ({ useNetwork: () => ({ isOffline: false }) }));
jest.mock("../../../hooks/useFeed", () => ({ notifyFeedUpdate: jest.fn() }));
jest.mock("../../../context/NetworkContext", () => ({
  useNetworkContext: () => ({ contractId: "C", rpcUrl: "https://rpc.test", network: { id: "T" } }),
}));
jest.mock("../../../context/ToastContext", () => ({
  useToast: () => ({
    showPending: jest.fn(),
    showSuccess: jest.fn(),
    showError: jest.fn(),
    dismissToast: jest.fn(),
  }),
}));
jest.mock("../../../utils/db", () => ({ addOptimisticPost: jest.fn() }));
jest.mock("../../../utils/sync", () => ({
  getSyncPendingPostsOptions: jest.fn(() => null),
  syncPendingPosts: jest.fn(),
}));

import CreatePostScreen from "../new";

beforeEach(() => {
  mockWallet = { address: "G" + "A".repeat(55), connected: true };
});

describe("Post composer accessibility", () => {
  it("moves from the text to Publish", () => {
    render(<CreatePostScreen />);

    expect(screen.UNSAFE_root).toHaveNoA11yViolations();
    expect(screen.UNSAFE_root).toHaveFocusOrder(["Post content", "Publish post"]);
  });

  it("announces why Publish is disabled before reaching it", () => {
    render(<CreatePostScreen />);
    fireEvent.changeText(screen.getByLabelText("Post content"), "x".repeat(300));

    const tree = JSON.stringify(screen.toJSON());
    const alert = tree.indexOf('"accessibilityRole":"alert"');
    expect(alert).toBeGreaterThan(-1);
    expect(alert).toBeLessThan(tree.indexOf('"accessibilityLabel":"Publish post"'));
  });

  it("offers a labelled way to connect a wallet", () => {
    mockWallet = { address: null, connected: false };
    render(<CreatePostScreen />);
    expect(screen.UNSAFE_root).toHaveFocusOrder(["Connect wallet"]);
  });
});
