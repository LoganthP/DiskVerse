import { Copy, FolderOpen, ListPlus, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { bytes, itemsText, plural } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { absolute, addToCleanup, copy, moveToBin, revealAll, useOffline, useSnapshot, useStore } from '../lib/store';
import type { Path } from '../lib/types';
import { Button } from './ui';

/** What is ticked, how much it is and what can be done with all of it. */
export function BulkBar({ paths, source, onClear, children }: { paths: Path[]; source: string; onClear: () => void; children?: ReactNode }) {
  const snap = useSnapshot();
  const away = useOffline();
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  const { data: m } = useQuery('measure', snap && paths.length ? { snapshot: snap.id, paths } : null, true);
  if (!paths.length) return null;
  const off = away ? 'The drive is not connected' : undefined;
  return (
    <section className="glass flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2" aria-label="Selection" data-testid="bulk-bar">
      <div className="num flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-0.5" role="status">
        <span className="font-semibold">{plural(paths.length, 'item')} selected</span>
        {m && <>
          <span className="text-soft">{bytes(m.logical)} file size</span>
          <span className="text-soft" title="Estimated from the scan. Checked on disk before anything moves">about {bytes(m.allocated)} on disk</span>
          {m.folders > 0 && <span className="text-dim">{itemsText(m.items - m.folders, m.folders)}, {plural(m.files, 'file')} in all</span>}
          {m.inside > 0 && <span className="text-dim">{plural(m.inside, 'item')} inside a selected folder, counted once</span>}
        </>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Button icon={<FolderOpen size={14} />} disabled={away} title={off ?? 'Show all of them in the file manager'} aria-label="Show in the file manager" onClick={() => revealAll(paths)} />
        <Button icon={<Copy size={14} />} title="Copy the full paths, one per line" aria-label="Copy paths" onClick={() => copy(paths.map(absolute).join('\n'), paths.length)} />
        <Button icon={<ListPlus size={14} />} disabled={away} title={off ?? 'Put them on your review list to decide later. Nothing is moved'} onClick={() => addToCleanup(paths, source)}>Add to review</Button>
        <Button kind="danger" icon={<Trash2 size={14} />} disabled={away} title={off ?? 'You see every item and confirm first'} onClick={() => moveToBin(paths)}>Move to {bin}</Button>
        <Button kind="ghost" icon={<X size={14} />} onClick={onClear}>Clear selection</Button>
      </div>
    </section>
  );
}
