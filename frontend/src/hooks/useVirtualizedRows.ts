import { useEffect, useRef, useState } from 'react';
import type { UIEvent } from 'react';

interface VirtualizedRowsOptions {
  rowHeight: number;
  maxHeight: number;
  headerHeight?: number;
  overscan?: number;
}

export function useVirtualizedRows<T>(items: readonly T[], options: VirtualizedRowsOptions) {
  const { rowHeight, maxHeight, headerHeight = 44, overscan = 4 } = options;
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    if (containerRef.current) containerRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [items]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  };
  const visibleCount =
    Math.ceil(Math.max(0, maxHeight - headerHeight) / rowHeight) + overscan * 2;
  const contentScrollTop = Math.max(0, scrollTop - headerHeight);
  const requestedStart = Math.max(0, Math.floor(contentScrollTop / rowHeight) - overscan);
  const firstIndex = Math.min(Math.max(0, items.length - visibleCount), requestedStart);
  const lastIndex = Math.min(items.length, firstIndex + visibleCount);

  return {
    containerRef,
    onScroll,
    visibleItems: items.slice(firstIndex, lastIndex),
    rowHeight,
    maxHeight,
    topSpacerHeight: firstIndex * rowHeight,
    bottomSpacerHeight: (items.length - lastIndex) * rowHeight,
  };
}
