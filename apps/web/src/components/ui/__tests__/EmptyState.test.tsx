import { fireEvent, render, screen } from "@testing-library/react";
import { EmptyState } from "../EmptyState";

describe("EmptyState (#2058)", () => {
  it("renders title, guidance description, illustration, and route link primary action", () => {
    render(
      <EmptyState
        testId="empty-feed"
        variant="feed"
        title="No posts yet"
        description="Follow creators or create a post to populate your feed."
        primaryAction={{ label: "Explore Creators", href: "/explore" }}
        secondaryAction={{ label: "Browse Pools", href: "/pools" }}
      />
    );

    const container = screen.getByTestId("empty-feed");
    expect(container).toHaveAttribute("data-empty-variant", "feed");
    expect(screen.getByRole("heading", { name: "No posts yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Follow creators or create a post to populate your feed.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore Creators" })).toHaveAttribute(
      "href",
      "/explore"
    );
    expect(screen.getByRole("link", { name: "Browse Pools" })).toHaveAttribute("href", "/pools");
  });

  it("renders button primary actions when onClick is supplied", () => {
    const onClear = jest.fn();
    render(
      <EmptyState
        variant="pools"
        headingLevel={3}
        title="No matching pools"
        description="Reset filters to see all community pools."
        primaryAction={{ label: "Clear filters", onClick: onClear }}
      />
    );

    expect(screen.getByRole("heading", { level: 3, name: "No matching pools" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
