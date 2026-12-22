/**
 * #2071 — the shared failure view.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { ErrorState } from "../ErrorState";

describe("ErrorState", () => {
  it("shows the title and message and retries on press", () => {
    const onRetry = jest.fn();
    render(<ErrorState message="Could not load posts" onRetry={onRetry} />);

    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText("Could not load posts")).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("uses a separate spoken label for the retry button when given one", () => {
    render(
      <ErrorState
        message="Failed"
        onRetry={jest.fn()}
        retryAccessibilityLabel="Retry loading pools"
      />
    );
    expect(screen.getByRole("button", { name: "Retry loading pools" })).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
  });

  it("offers no retry when repeating the request is unsafe", () => {
    render(<ErrorState message="Unconfirmed" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("drops the title in the inline variant", () => {
    render(<ErrorState variant="inline" message="Could not load more" onRetry={jest.fn()} />);
    expect(screen.queryByText("Something went wrong")).toBeNull();
    expect(screen.getByText("Could not load more")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
