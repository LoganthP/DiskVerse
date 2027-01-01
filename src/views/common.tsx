import { FolderOpen, ListPlus, Orbit, ScanSearch } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Line, List } from '../components/List';
import { Button, Check2, Dot, Empty, Modal, PathText, SortHead } from '../components/ui';
import { bytes, extension, fileDate, key, sizeOf } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { reveal, showInUniverse, useMetric, useStore } from '../lib/store';
import type { Item, Path, SortKey } from '../lib/types';

export const ScanButton = ({ children = 'Scan storage' }: { children?: ReactNode }) => (
  <Button kind="solid" icon={<ScanSearch size={14} />} onClick={() => useStore.setState({ dialog: 'scan' })}>{children}</Button>
);
export function NoScan() {
  return (
    <Empty icon={<Orbit size={34} strokeWidth={1.4} />} title="Nothing scanned yet" action={<ScanButton />}>
      Pick a drive or folder. DiskVerse reads its names and sizes and maps where the space goes.
    </Empty>
  );
}

export function Actions({ path, isDir = false }: { path: Path; isDir?: boolean }) {
  return (
    <span className="flex shrink-0">
      <Button kind="ghost" icon={<Orbit size={14} />} aria-label="Show in Storage Universe" title="Show in Storage Universe" onClick={(e) => { e.stopPropagation(); showInUniverse(path, isDir); }} />
      <Button kind="ghost" icon={<FolderOpen size={14} />} aria-label="Show in folder" title="Show in the file manager" onClick={(e) => { e.stopPropagation(); reveal(path); }} />
    </span>
  );
}

export function FileTable({ items, picked, open, onPick, sort, desc, onSort, onOpen, onLook, onMenu }: {
  items: Item[]; picked: Set<string>; open: Path | null; onPick: (p: Path[], on: boolean) => void;
  sort: SortKey; desc: boolean; onSort: (k: SortKey, d: boolean) => void; onOpen: (i: Item) => void;
  onLook: (i: Item) => void; onMenu: (i: Item, x: number, y: number) => void;
}) {
  const metric = useMetric();
  const waiting = useReview();
  const all = items.length > 0 && items.every((i) => picked.has(key(i.path)));
  const some = items.some((i) => picked.has(key(i.path)));
  const head = { sort, desc, onSort };
  return (
    <div className="glass flex min-h-0 min-w-0 flex-1 flex-col p-2">
      <div className="flex items-center gap-3 px-2.5 py-1.5">
        <Check2 on={all || (some && 'mixed')} onChange={() => onPick(items.map((i) => i.path), !all)} label="Select all" />
        <SortHead id="name" {...head} className="flex-1">Name</SortHead>
        <span className="th w-[38%]">Location</span>
        <SortHead id="type" {...head} className="w-[64px]">Type</SortHead>
        <SortHead id="modified" {...head} className="w-[96px]">Modified</SortHead>
        <SortHead id="size" {...head} className="w-[84px] justify-end">Size</SortHead>
        <span className="w-[60px]" />
      </div>
      <List items={items} height={34} label="Files" render={(i) => (
        <Line tabIndex={0} aria-selected={!!open && key(open) === key(i.path)} className="row h-[33px] cursor-default gap-3 px-2.5"
          onClick={(e) => { if (e.detail > 1) { if (e.detail === 2) onLook(i); } else if (e.ctrlKey || e.metaKey) onPick([i.path], !picked.has(key(i.path))); else onOpen(i); }}
          onContextMenu={(e) => { e.preventDefault(); onMenu(i, e.clientX, e.clientY); }}
          onKeyDown={(e) => { if (e.key === ' ' && e.target === e.currentTarget) { e.preventDefault(); onPick([i.path], !picked.has(key(i.path))); } if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(i); if (isMenuKey(e)) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); onMenu(i, r.left + 40, r.bottom); } }}>
          <Check2 on={picked.has(key(i.path))} onChange={() => onPick([i.path], !picked.has(key(i.path)))} label={`Select ${i.name}`} />
          <span className="flex min-w-0 flex-1 items-center gap-2"><Dot cat={i.cat} /><span className="truncate font-medium" title={i.name}>{i.name}</span>{waiting.has(key(i.path)) && <InReview />}</span>
          <PathText path={i.path.slice(0, -1)} className="w-[38%] text-dim" />
          <span className="w-[64px] truncate text-dim">{extension(i.name) || '–'}</span>
          <span className="num w-[96px] shrink-0 truncate text-soft">{fileDate(i.modified)}</span>
          <span className="num w-[84px] text-right font-medium">{bytes(sizeOf(i, metric))}</span>
          <Actions path={i.path} />
        </Line>
      )} />
    </div>
  );
}

/** Keys of everything on the review list of the scan shown. */
export function useReview(): Set<string> {
  const snapshot = useStore((s) => s.current);
  const { data } = useQuery('queue', snapshot ? { snapshot } : null, true);
  return useMemo(() => new Set(data?.map((q) => key(q.path))), [data]);
}
export const InReview = () => <span className="shrink-0 rounded-[5px] border border-line px-1.5 text-[11px] text-soft" title="Waiting in your review list">In review</span>;
export const isMenuKey = (e: { key: string; shiftKey: boolean }) => e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');

export function togglePaths(set: Set<string>, paths: Path[], on: boolean): Set<string> {
  const next = new Set(set);
  for (const p of paths) on ? next.add(key(p)) : next.delete(key(p));
  return next;
}
/** Asks for a file name: with the system's dialog in the app, with a field elsewhere. */
export function SavePath({ title, name, hint, onClose, onSave }: { title: string; name: string; hint: string; onClose: () => void; onSave: (t: string) => void }) {
  const [v, set] = useState('');
  return (
    <Modal title={title} width={480} onClose={onClose} footer={<Button kind="solid" disabled={!v} onClick={() => onSave(v)}>Export</Button>}>
      <label className="grid gap-1.5 text-soft">{hint}<input className="field" value={v} onChange={(e) => set(e.target.value)} placeholder={name} aria-label="Export path" /></label>
    </Modal>
  );
}
export const AddIcon = <ListPlus size={14} />;
