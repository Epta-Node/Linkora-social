"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface WindowVirtualRange {
  startIndex: number;
  endIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  totalHeight: number;
  isVirtualized: boolean;
}

export interface ComputeVisibleRangeParams {
  itemCount: number;
  scrollOffset: number;
  viewportHeight: number;
  getItemHeight: (index: number) => number;
  gap: number;
  overscan: number;
  threshold: number;
}

/**
 * Computes the visible slice `[startIndex, endIndex]` and surrounding spacer
 * heights for a variable-height vertical list. Pure function so it can be unit
 * tested and benchmarked deterministically outside the DOM.
 */
export function computeVisibleRange({
  itemCount,
  scrollOffset,
  viewportHeight,
  getItemHeight,
  gap,
  overscan,
  threshold,
}: ComputeVisibleRangeParams): WindowVirtualRange {
  if (itemCount <= 0) {
    return {
      startIndex: 0,
      endIndex: -1,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
      totalHeight: 0,
      isVirtualized: false,
    };
  }

  // Keep small lists unwindowed so initial page renders and short feeds stay zero-overhead.
  if (itemCount <= threshold) {
    return {
      startIndex: 0,
      endIndex: itemCount - 1,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
      totalHeight: 0,
      isVirtualized: false,
    };
  }

  const starts = new Float64Array(itemCount);
  const ends = new Float64Array(itemCount);
  let cursor = 0;

  for (let i = 0; i < itemCount; i++) {
    starts[i] = cursor;
    const height = Math.max(1, getItemHeight(i));
    ends[i] = cursor + height;
    cursor = ends[i] + (i < itemCount - 1 ? gap : 0);
  }

  const totalHeight = cursor;
  const viewTop = Math.max(0, scrollOffset);
  const viewBottom = viewTop + Math.max(1, viewportHeight);

  // Binary search first item whose bottom extends past viewTop.
  let low = 0;
  let high = itemCount - 1;
  let firstVisible = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (ends[mid] >= viewTop) {
      firstVisible = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  // Binary search last item whose top is above viewBottom.
  low = firstVisible;
  high = itemCount - 1;
  let lastVisible = firstVisible;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= viewBottom) {
      lastVisible = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(itemCount - 1, lastVisible + overscan);

  const topSpacerHeight = starts[startIndex];
  const bottomSpacerHeight = Math.max(0, totalHeight - ends[endIndex]);

  return {
    startIndex,
    endIndex,
    topSpacerHeight,
    bottomSpacerHeight,
    totalHeight,
    isVirtualized: true,
  };
}

export interface UseWindowVirtualizerOptions {
  itemCount: number;
  getItemKey: (index: number) => string | number;
  estimatedItemHeight?: number;
  gap?: number;
  overscan?: number;
  virtualizeThreshold?: number;
}

export function useWindowVirtualizer({
  itemCount,
  getItemKey,
  estimatedItemHeight = 200,
  gap = 16,
  overscan = 5,
  virtualizeThreshold = 24,
}: UseWindowVirtualizerOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const heightsRef = useRef<Map<string, number>>(new Map());
  const observersRef = useRef<Map<string, ResizeObserver>>(new Map());
  const frameRef = useRef<number | null>(null);

  const [scrollState, setScrollState] = useState<{ scrollOffset: number; viewportHeight: number }>({
    scrollOffset: 0,
    viewportHeight: 800,
  });
  const [measureVersion, setMeasureVersion] = useState(0);

  const updateScroll = useCallback(() => {
    frameRef.current = null;
    if (typeof window === "undefined") return;

    const containerTop = containerRef.current
      ? containerRef.current.getBoundingClientRect().top + window.scrollY
      : 0;
    const scrollOffset = Math.max(0, window.scrollY - containerTop);
    const viewportHeight = window.innerHeight || 800;

    setScrollState((prev) =>
      Math.abs(prev.scrollOffset - scrollOffset) < 1 && prev.viewportHeight === viewportHeight
        ? prev
        : { scrollOffset, viewportHeight }
    );
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const scheduleUpdate = () => {
      if (frameRef.current !== null) return;
      if (typeof window.requestAnimationFrame === "function") {
        frameRef.current = window.requestAnimationFrame(updateScroll);
      } else {
        frameRef.current = window.setTimeout(updateScroll, 16);
      }
    };

    updateScroll();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });

    return () => {
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      if (frameRef.current !== null) {
        if (typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(frameRef.current);
        } else {
          window.clearTimeout(frameRef.current);
        }
        frameRef.current = null;
      }
    };
  }, [updateScroll]);

  useEffect(() => {
    const observers = observersRef.current;
    return () => {
      observers.forEach((observer) => observer.disconnect());
      observers.clear();
    };
  }, []);

  const measureElement = useCallback(
    (index: number) => (node: HTMLDivElement | null) => {
      const key = String(getItemKey(index));
      const prevObserver = observersRef.current.get(key);
      if (prevObserver) {
        prevObserver.disconnect();
        observersRef.current.delete(key);
      }

      if (!node) return;

      const recordHeight = (nextHeight: number) => {
        if (nextHeight <= 0) return;
        const previous = heightsRef.current.get(key);
        if (previous === undefined || Math.abs(previous - nextHeight) >= 1) {
          heightsRef.current.set(key, nextHeight);
          setMeasureVersion((v) => v + 1);
        }
      };

      const initialHeight = node.getBoundingClientRect().height || node.offsetHeight;
      recordHeight(initialHeight);

      if (typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver((entries) => {
          const entry = entries[0];
          const next = entry?.contentRect?.height || node.getBoundingClientRect().height;
          recordHeight(next);
        });
        observer.observe(node);
        observersRef.current.set(key, observer);
      }
    },
    [getItemKey]
  );

  const getItemHeight = useCallback(
    (index: number) => {
      const key = String(getItemKey(index));
      return heightsRef.current.get(key) ?? estimatedItemHeight;
    },
    [estimatedItemHeight, getItemKey]
  );

  const range = useMemo(
    () =>
      computeVisibleRange({
        itemCount,
        scrollOffset: scrollState.scrollOffset,
        viewportHeight: scrollState.viewportHeight,
        getItemHeight,
        gap,
        overscan,
        threshold: virtualizeThreshold,
      }),
    // measureVersion forces recalculation when measured row heights settle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      itemCount,
      scrollState.scrollOffset,
      scrollState.viewportHeight,
      getItemHeight,
      gap,
      overscan,
      virtualizeThreshold,
      measureVersion,
    ]
  );

  return {
    containerRef,
    measureElement,
    range,
  };
}
