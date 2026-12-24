import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VirtualizedFeedList } from "../VirtualizedFeedList";

interface Item {
  id: string;
  label: string;
}

function makeItems(count: number): Item[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `item-${idx}`,
    label: `Feed Item ${idx}`,
  }));
}

describe("VirtualizedFeedList (#2061)", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: 0 });
  });

  it("renders all rows when list length is at or below threshold", () => {
    const items = makeItems(10);
    render(
      <VirtualizedFeedList
        items={items}
        getKey={(item) => item.id}
        virtualizeThreshold={24}
        renderItem={(item) => <article data-testid="row">{item.label}</article>}
      />
    );

    const list = screen.getByTestId("post-list");
    expect(list).toHaveAttribute("data-virtualized", "false");
    expect(screen.getAllByTestId("row")).toHaveLength(10);
  });

  it("renders a bounded window of rows for large feeds and updates on scroll", async () => {
    const items = makeItems(500);
    render(
      <VirtualizedFeedList
        items={items}
        getKey={(item) => item.id}
        virtualizeThreshold={24}
        estimatedItemHeight={200}
        overscan={3}
        renderItem={(item) => <article data-testid="row">{item.label}</article>}
      />
    );

    const list = screen.getByTestId("post-list");
    expect(list).toHaveAttribute("data-virtualized", "true");
    expect(list).toHaveAttribute("data-total-count", "500");

    const initialRendered = screen.getAllByTestId("row");
    expect(initialRendered.length).toBeLessThan(20);
    expect(screen.getByText("Feed Item 0")).toBeInTheDocument();
    expect(screen.queryByText("Feed Item 250")).not.toBeInTheDocument();

    act(() => {
      (window as unknown as { scrollY: number }).scrollY = 250 * 216;
      fireEvent.scroll(window);
    });

    await waitFor(() => expect(screen.getByText("Feed Item 250")).toBeInTheDocument());
    expect(screen.queryByText("Feed Item 0")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("row").length).toBeLessThan(20);
  });

  it("renders FeedSkeleton while loading", () => {
    render(
      <VirtualizedFeedList
        items={[]}
        isLoading
        getKey={(item: Item) => item.id}
        renderItem={(item) => <div>{item.label}</div>}
      />
    );

    expect(screen.getByTestId("feed-skeleton")).toBeInTheDocument();
  });
});
