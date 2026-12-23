/**
 * #2073 — render tests for both empty states: the themed one used by the
 * mini-app launcher and the shared one used by the network screens.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { EmptyState as LauncherEmptyState } from "../EmptyState";
import { EmptyState } from "../states/EmptyState";

describe("states/EmptyState", () => {
  it("renders the copy and hides the decorative icon", () => {
    render(<EmptyState icon="📭" title="No posts yet" subtitle="Be the first." />);

    expect(screen.getByText("No posts yet")).toBeTruthy();
    expect(screen.getByText("Be the first.")).toBeTruthy();
    expect(screen.queryByText("📭")).toBeNull();
    expect(screen.getByText("📭", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("runs its action", () => {
    const onAction = jest.fn();
    render(
      <EmptyState
        icon=""
        title="T"
        subtitle="S"
        actionLabel="Explore creators"
        onAction={onAction}
      />
    );
    fireEvent.press(screen.getByRole("button", { name: "Explore creators" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.UNSAFE_root).toHaveNoA11yViolations();
  });
});

describe("EmptyState", () => {
  it("renders the copy and runs its action", () => {
    const onActionPress = jest.fn();
    render(
      <LauncherEmptyState
        title="No Mini Apps"
        description="Install one."
        actionText="Browse"
        onActionPress={onActionPress}
      />
    );
    expect(screen.getByText("No Mini Apps")).toBeTruthy();
    expect(screen.getByText("Install one.")).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Browse" }));
    expect(onActionPress).toHaveBeenCalledTimes(1);
  });

  it("shows no button without a handler", () => {
    render(<LauncherEmptyState title="T" description="D" actionText="Browse" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows placeholders instead of copy while loading", () => {
    render(<LauncherEmptyState title="T" description="D" isLoading />);
    expect(screen.getByTestId("empty-state-loading")).toBeTruthy();
    expect(screen.queryByText("T")).toBeNull();
import React from "react";
import { render } from "@testing-library/react-native";

import { EmptyState } from "../states";

describe("EmptyState snapshots", () => {
  it("matches snapshot for titled variant", () => {
    const { toJSON } = render(
      <EmptyState icon="📝" title="No posts yet" subtitle="" testID="empty-titled" />
    );

    expect(toJSON()).toMatchSnapshot();
  });

  it("matches snapshot for described variant", () => {
    const { toJSON } = render(
      <EmptyState
        icon="🔍"
        title="Nothing found"
        subtitle="Try a different search term."
        testID="empty-described"
      />
    );

    expect(toJSON()).toMatchSnapshot();
  });

  it("matches snapshot for action variant", () => {
    const { toJSON } = render(
      <EmptyState
        icon="🚀"
        title="Start exploring"
        subtitle="Follow creators to see posts in your feed."
        actionLabel="Explore"
        onAction={() => {}}
        testID="empty-action"
      />
    );

    expect(toJSON()).toMatchSnapshot();
  });
});
