import { fireEvent, render, screen } from "@testing-library/react";
import { EmptyFeedState } from "../EmptyFeedState";

const mockShouldShowOnboarding = jest.fn(() => false);

jest.mock("@/contexts/OnboardingContext", () => ({
  useOnboarding: () => ({
    shouldShowOnboarding: mockShouldShowOnboarding,
  }),
}));

describe("EmptyFeedState", () => {
  beforeEach(() => {
    mockShouldShowOnboarding.mockReturnValue(false);
  });

  it("renders explore welcome variant and quick action links", () => {
    mockShouldShowOnboarding.mockReturnValue(true);
    render(<EmptyFeedState variant="explore" />);

    expect(screen.getByRole("heading", { name: "Welcome to Linkora!" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explore/i })).toHaveAttribute("href", "/explore");
    expect(screen.getByRole("link", { name: "Start Onboarding" })).toHaveAttribute(
      "href",
      "/onboarding"
    );
  });

  it("renders following empty variant", () => {
    render(<EmptyFeedState variant="following" />);

    expect(screen.getByRole("heading", { name: "Your Feed is Empty" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore Creators" })).toHaveAttribute(
      "href",
      "/explore"
    );
  });

  it("renders no-results variant and invokes onClearFilters", () => {
    const onClearFilters = jest.fn();
    render(<EmptyFeedState variant="no-results" onClearFilters={onClearFilters} />);

    expect(screen.getByRole("heading", { name: "No posts found" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("renders search-error variant and invokes onRetry", () => {
    const onRetry = jest.fn();
    render(<EmptyFeedState variant="search-error" onRetry={onRetry} />);

    expect(screen.getByRole("heading", { name: "Search couldn't load" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
