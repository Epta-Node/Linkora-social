/** #2066 — opening a profile from a link that names a handle. */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import ProfileDetailScreen from "../[address]";
import { resolveProfileHandle } from "../../../utils/profileLookup";

const mockReplace = jest.fn();
let mockParams: { address?: string } = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace }),
  useLocalSearchParams: () => mockParams,
}));

const mockUseProfile = jest.fn();
jest.mock("../../../hooks/useProfile", () => ({
  useProfile: (address: string) => {
    mockUseProfile(address);
    return { profile: { address }, loading: false, error: null, refresh: jest.fn() };
  },
}));
jest.mock("../../../hooks/useAuthorPosts", () => ({
  useAuthorPosts: () => ({ posts: [], error: null, refresh: jest.fn(), loadMore: jest.fn() }),
}));
jest.mock("../../../hooks/useWallet", () => ({ useWallet: () => ({ address: null }) }));
jest.mock("../../../components/PostCard", () => ({ PostCard: () => null }));
jest.mock("../../../components/AnalyticsCard", () => ({ AnalyticsCard: () => null }));
jest.mock("../../../components/ProfileHeader", () => {
  const { Text } = jest.requireActual("react-native");
  return {
    __esModule: true,
    default: ({ profile }: { profile: { address: string } }) => <Text>{profile.address}</Text>,
  };
});
jest.mock("../../../utils/profileLookup", () => ({ resolveProfileHandle: jest.fn() }));

const mockedResolve = jest.mocked(resolveProfileHandle);

describe("ProfileDetailScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    mockParams = { address: "@alice" };
  });
  afterEach(() => jest.restoreAllMocks());

  it("opens an address without a lookup", () => {
    mockParams = { address: "GALICE" };
    render(<ProfileDetailScreen />);
    expect(screen.getByText("GALICE")).toBeTruthy();
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it("looks a handle up, then shows its profile", async () => {
    mockedResolve.mockResolvedValue("GALICE");
    render(<ProfileDetailScreen />);

    expect(screen.getByTestId("profile-handle-loading")).toBeTruthy();
    expect(await screen.findByText("GALICE")).toBeTruthy();
    expect(mockedResolve).toHaveBeenCalledWith("@alice");
    expect(mockUseProfile).not.toHaveBeenCalledWith("@alice");
  });

  it("shows the fallback, with a way to the feed, for an unknown handle", async () => {
    mockedResolve.mockResolvedValue(null);
    render(<ProfileDetailScreen />);

    fireEvent.press(await screen.findByRole("button", { name: "Go to the feed" }));
    expect(mockReplace).toHaveBeenCalledWith("/feed");
  });

  it("offers a retry when the lookup fails", async () => {
    mockedResolve.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("GALICE");
    render(<ProfileDetailScreen />);

    fireEvent.press(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("GALICE")).toBeTruthy());
    expect(screen.queryByTestId("link-not-found")).toBeNull();
  });
});
