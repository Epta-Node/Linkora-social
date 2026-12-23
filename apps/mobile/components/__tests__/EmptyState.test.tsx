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
