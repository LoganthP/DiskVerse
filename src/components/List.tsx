import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, type ReactNode } from 'react';

/** Virtualised rows: only what is visible exists in the DOM. */
export function List<T>({ items, height = 34, render, label, onEnd, scrollTo, className = '', fit }: {
  items: T[]; height?: number; render: (item: T, index: number) => ReactNode; label: string; onEnd?: () => void;
  scrollTo?: number; className?: string;
  /** As tall as its rows, up to the space there is. Otherwise it always fills the space. */
  fit?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => height, overscan: 12 });
  const rows = v.getVirtualItems();
  const last = rows.at(-1)?.index ?? 0;
  useEffect(() => {
    if (items.length && last >= items.length - 30) onEnd?.();
  }, [last, items.length, onEnd]);
  useEffect(() => {
    if (scrollTo !== undefined && scrollTo >= 0) v.scrollToIndex(scrollTo, { align: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo]);
  return (
    <div ref={box} style={fit ? { flex: `0 1 ${v.getTotalSize()}px` } : undefined} className={`scroll min-h-0 ${fit ? '' : 'flex-1'} ${className}`} role="listbox" aria-label={label} aria-multiselectable tabIndex={-1}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {rows.map((r) => (
          <div key={r.key} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: r.size, transform: `translateY(${r.start}px)` }}>
            {render(items[r.index], r.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
