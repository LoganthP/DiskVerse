import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';

/** One row of a `List`. It may hold buttons and check boxes of its own, which an `option` may not. */
export function Line({ children, ...p }: HTMLAttributes<HTMLDivElement> & { 'data-state'?: string }) {
  return <div role="row" {...p}><div role="gridcell" className="contents">{children}</div></div>;
}

/** Virtualised rows: only what is visible exists in the DOM. */
export function List<T>({ items, height = 34, render, label, onEnd, scrollTo, className = '', fit, plain }: {
  items: T[]; height?: number; render: (item: T, index: number) => ReactNode; label: string; onEnd?: () => void;
  scrollTo?: number; className?: string;
  /** As tall as its rows, up to the space there is. Otherwise it always fills the space. */
  fit?: boolean;
  /** Entries without a selection of their own. */
  plain?: boolean;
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
    <div ref={box} style={fit ? { flex: `0 1 ${v.getTotalSize()}px` } : undefined} className={`scroll min-h-0 ${fit ? '' : 'flex-1'} ${className}`} role={plain ? 'list' : 'grid'} aria-label={label} aria-multiselectable={plain ? undefined : true} tabIndex={-1}>
      <div role={plain ? 'presentation' : 'rowgroup'} style={{ height: v.getTotalSize(), position: 'relative' }}>
        {rows.map((r) => (
          <div key={r.key} role={plain ? 'listitem' : 'presentation'} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: r.size, transform: `translateY(${r.start}px)` }}>
            {render(items[r.index], r.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
