import { useRef, type MouseEvent } from 'react';
import type { Path } from '../lib/types';
import type { Cell } from './layout';

export interface MapActions {
  /** A plain click: select, or let go of what is selected. `null` is the empty background. */
  onPick: (p: Path | null) => void;
  /** Adds to or removes from the selection. */
  onSelect: (p: Path | null, multi: boolean) => void;
  /** Double click on a folder. */
  onNavigate: (p: Path) => void;
  /** Double click on a file. */
  onPreview?: (p: Path) => void;
}

/**
 * One rule for every map. The first click acts at once. Because the camera starts to move with
 * it, a double click means what its FIRST click hit, not what has moved under the pointer since.
 */
export function useClicks(a: MapActions, base: Path) {
  const first = useRef<Cell | null>(null);
  const place = (c: Cell): Path | null => (c.kind === 'rest' && c.path.length <= base.length ? null : c.path);
  return (e: MouseEvent, hit: () => Cell | null) => {
    if (e.detail === 2) {
      const c = first.current;
      const p = c && place(c);
      if (!c || !p) return;
      if (c.kind === 'file') {
        // The first click may have let go of it.
        a.onSelect(p, false);
        a.onPreview?.(p);
      } else a.onNavigate(p);
      return;
    }
    if (e.detail > 2) return;
    const c = hit();
    first.current = c;
    if (!c) return a.onPick(null);
    const p = place(c);
    if (!p) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      first.current = null;
      a.onSelect(p, true);
    } else a.onPick(p);
  };
}
