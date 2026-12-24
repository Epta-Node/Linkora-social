#!/usr/bin/env node
/**
 * Scroll windowing benchmark for issue #2061.
 * Compares unvirtualized (all rows mounted) vs windowed rendering across feed sizes.
 */

function computeVisibleRange({
  itemCount,
  scrollOffset,
  viewportHeight,
  getItemHeight,
  gap,
  overscan,
  threshold,
}) {
  if (itemCount <= 0) {
    return { startIndex: 0, endIndex: -1, renderedCount: 0, isVirtualized: false };
  }
  if (itemCount <= threshold) {
    return { startIndex: 0, endIndex: itemCount - 1, renderedCount: itemCount, isVirtualized: false };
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

  const viewTop = Math.max(0, scrollOffset);
  const viewBottom = viewTop + Math.max(1, viewportHeight);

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
  return {
    startIndex,
    endIndex,
    renderedCount: endIndex - startIndex + 1,
    isVirtualized: true,
  };
}

const sizes = [100, 500, 1000, 5000];
const viewportHeight = 800;
const itemHeight = 200;
const gap = 16;
const overscan = 5;
const threshold = 24;
const scrollSteps = 120;

// Warm up V8 JIT before measuring
for (let w = 0; w < 20; w++) {
  computeVisibleRange({
    itemCount: 200,
    scrollOffset: w * 100,
    viewportHeight,
    getItemHeight: () => itemHeight,
    gap,
    overscan,
    threshold,
  });
}

for (const itemCount of sizes) {
  const beforeStart = performance.now();
  let beforeNodesTotal = 0;
  for (let step = 0; step < scrollSteps; step++) {
    const fullList = new Array(itemCount);
    for (let i = 0; i < itemCount; i++) {
      fullList[i] = { index: i, top: i * (itemHeight + gap), height: itemHeight };
    }
    beforeNodesTotal += fullList.length;
  }
  const beforeMs = performance.now() - beforeStart;

  const afterStart = performance.now();
  let afterNodesTotal = 0;
  let maxWindowRows = 0;
  const maxScroll = Math.max(0, itemCount * (itemHeight + gap) - viewportHeight);

  for (let step = 0; step < scrollSteps; step++) {
    const scrollOffset = (maxScroll * step) / Math.max(1, scrollSteps - 1);
    const range = computeVisibleRange({
      itemCount,
      scrollOffset,
      viewportHeight,
      getItemHeight: () => itemHeight,
      gap,
      overscan,
      threshold,
    });
    afterNodesTotal += range.renderedCount;
    if (range.renderedCount > maxWindowRows) maxWindowRows = range.renderedCount;
  }
  const afterMs = performance.now() - afterStart;

  const avgAfterRows = (afterNodesTotal / scrollSteps).toFixed(1);
  const domReductionPct = (((itemCount - Number(avgAfterRows)) / itemCount) * 100).toFixed(1);
  console.log(
    `items=${itemCount} | before_rows=${itemCount} | after_avg_rows=${avgAfterRows} (max=${maxWindowRows}) | dom_reduction=${domReductionPct}% | before_ms=${beforeMs.toFixed(2)} | after_ms=${afterMs.toFixed(2)}`
  );
}
