"use client";

import React, { useCallback } from "react";
import { FeedSkeleton } from "@/components/skeletons";
import { useWindowVirtualizer } from "@/hooks/useWindowVirtualizer";

export interface VirtualizedFeedListProps<T> {
  items: T[];
  getKey: (item: T) => string | number;
  renderItem: (item: T, index: number) => React.ReactNode;
  /** Shows the feed skeleton state while the list is initially loading. */
  isLoading?: boolean;
  /** Minimum item count before windowed rendering activates (default 24). */
  virtualizeThreshold?: number;
  /** Estimated height (px) per row before DOM measurement. */
  estimatedItemHeight?: number;
  /** Vertical gap (px) matching `space-y-4` (16px). */
  gap?: number;
  /** Extra rows rendered above and below the viewport. */
  overscan?: number;
  className?: string;
  "data-testid"?: string;
}

/**
 * Windowed renderer for long feed lists (#2061).
 *
 * Measures mounted items dynamically via `ResizeObserver`, keeps total scroll
 * height accurate via top/bottom padding spacers, and bounds DOM nodes once the
 * list exceeds `virtualizeThreshold` so long sessions stay smooth.
 */
export function VirtualizedFeedList<T>({
  items,
  getKey,
  renderItem,
  isLoading = false,
  virtualizeThreshold = 24,
  estimatedItemHeight = 200,
  gap = 16,
  overscan = 5,
  className = "",
  "data-testid": dataTestId = "post-list",
}: VirtualizedFeedListProps<T>) {
  const getItemKey = useCallback((index: number) => getKey(items[index]), [getKey, items]);

  const { containerRef, measureElement, range } = useWindowVirtualizer({
    itemCount: items.length,
    getItemKey,
    estimatedItemHeight,
    gap,
    overscan,
    virtualizeThreshold,
  });

  if (isLoading) {
    return <FeedSkeleton />;
  }

  const visibleItems =
    range.endIndex >= range.startIndex ? items.slice(range.startIndex, range.endIndex + 1) : [];

  return (
    <div
      ref={containerRef}
      data-testid={dataTestId}
      data-virtualized={range.isVirtualized ? "true" : "false"}
      data-total-count={items.length}
      data-rendered-count={visibleItems.length}
      style={
        range.isVirtualized
          ? {
              paddingTop: `${range.topSpacerHeight}px`,
              paddingBottom: `${range.bottomSpacerHeight}px`,
            }
          : undefined
      }
      className={`space-y-4 ${className}`.trim()}
    >
      {visibleItems.map((item, offset) => {
        const actualIndex = range.startIndex + offset;
        const key = getKey(item);
        return (
          <div key={key} ref={measureElement(actualIndex)} data-virtual-index={actualIndex}>
            {renderItem(item, actualIndex)}
          </div>
        );
      })}
    </div>
  );
}
