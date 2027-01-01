import { useCallback, useEffect, useMemo, useState } from 'react';
import { BulkBar } from '../components/Bulk';
import { Inspector } from '../components/Inspector';
import { ContextMenu, type MenuState } from '../components/Menu';
import { Button, Empty, Failed, Page, SkeletonRows } from '../components/ui';
import { LABEL, LEGEND } from '../lib/colors';
import { bytes, count, extension, key, percent, plural, sizeOf, unitStep } from '../lib/format';
import { useDebounced, useQuery, useSticky } from '../lib/hooks';
import { preview, useMetric, useSnapshot, useStore } from '../lib/store';
import type { Category, Path, SortKey } from '../lib/types';
import { FileTable, NoScan, togglePaths } from './common';

const PRESETS = [
  { id: 'top20', label: 'Top 20', limit: 20, mb: 0 }, { id: 'top50', label: 'Top 50', limit: 50, mb: 0 }, { id: 'top100', label: 'Top 100', limit: 100, mb: 0 }, { id: 'top500', label: 'Top 500', limit: 500, mb: 0 },
  { id: '100', label: 'Above 100 MB', limit: 5000, mb: 100 }, { id: '500', label: 'Above 500 MB', limit: 5000, mb: 500 }, { id: '1g', label: 'Above 1 GB', limit: 5000, mb: -1 },
  { id: 'custom', label: 'Custom size', limit: 5000, mb: 0 },
];

export function LargeFiles() {
  const snap = useSnapshot();
  const metric = useMetric();
  const [preset, setPreset] = useSticky('large.preset', 'top100');
  const [custom, setCustom] = useSticky('large.custom', '50');
  const [cat, setCat] = useSticky<Category | ''>('large.cat', '');
  const [ext, setExt] = useSticky('large.ext', '');
  const [folder, setFolder] = useSticky('large.folder', '');
  const [sort, setSort] = useSticky<SortKey>('large.sort', 'size');
  const [desc, setDesc] = useSticky('large.desc', true);
  const [picked, setPicked] = useState(new Set<string>());
  // This page's own selection; the map keeps its own.
  const [open, setOpen] = useState<Path | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const jump = useStore((s) => s.largeFilter);
  useEffect(() => {
    if (!jump) return;
    setCat(jump.cat ?? '');
    setExt(jump.ext ?? '');
    setFolder('');
    if (jump.preset) setPreset(jump.preset);
    useStore.setState({ largeFilter: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);
  const term = useDebounced(ext);
  const cust = useDebounced(custom);
  const p = PRESETS.find((x) => x.id === preset)!;
  const mb = unitStep() ** 2;
  const min = preset === 'custom' ? Math.max(0, Number(cust) || 0) * mb : p.mb < 0 ? unitStep() ** 3 : p.mb * mb;
  const top = useQuery('children', snap ? { snapshot: snap.id, path: [], sort: 'size', desc: true, metric, limit: 60 } : null);
  const folders = top.data?.items.filter((i) => i.isDir) ?? [];
  const where = folders.some((f) => f.name === folder) ? [folder] : [];
  const ask = snap ? { snapshot: snap.id, path: where, sort: 'size' as const, desc: true, metric, limit: p.limit, filter: { minSize: min, categories: cat ? [cat] : [], extensions: term.split(/[\s,]+/).filter(Boolean) } } : null;
  // The index answers within milliseconds; the exact totals follow when every file was looked at.
  const quick = useQuery('files', ask && { ...ask, quick: true }, true);
  const partial = !!quick.data && !quick.loading && !quick.data.complete;
  const full = useQuery('files', partial && ask ? { ...ask, channel: 'large' } : null);
  const data = full.data ?? quick.data;
  const error = full.error ?? quick.error;
  const rows = useMemo(() => {
    const l = [...(data?.items ?? [])];
    // The engine picks the largest; other orders only rearrange that same set.
    const f = { size: (a: typeof l[0], b: typeof l[0]) => sizeOf(a, metric) - sizeOf(b, metric), name: (a: typeof l[0], b: typeof l[0]) => a.name.localeCompare(b.name), modified: (a: typeof l[0], b: typeof l[0]) => a.modified - b.modified, type: (a: typeof l[0], b: typeof l[0]) => extension(a.name).localeCompare(extension(b.name)) }[sort];
    l.sort((a, b) => (desc ? -f(a, b) : f(a, b)));
    return l;
  }, [data, sort, desc, metric]);
  // A file that is no longer listed must not stay described next to the list.
  useEffect(() => { if (open && data && !quick.loading && !data.items.some((i) => key(i.path) === key(open))) setOpen(null); }, [data, open, quick.loading]);
  if (!snap) return <NoScan />;
  const chosen = rows.filter((r) => picked.has(key(r.path)));
  const shown = rows.reduce((a, r) => a + sizeOf(r, metric), 0);
  const exact = !!data?.complete;
  const matched = data && (metric === 'logical' ? data.matchedLogical : data.matchedAllocated);
  const filtered = !!(cat || term.trim() || where.length || preset !== 'top100');
  const note = !data ? 'Reading the index' : !exact ? `${count(rows.length)} largest so far, counting the rest` : min > 0 ? `${plural(data.matched, 'file')} match, ${bytes(matched ?? 0)}` : `${count(rows.length)} largest of ${plural(data.matched, 'file')}`;
  return (
    <Page title="Large Files" note={note}>
      <div className="flex flex-wrap items-center gap-2">
        <select className="field" aria-label="Which files" value={preset} onChange={(e) => setPreset(e.target.value)}>{PRESETS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        {preset === 'custom' && <label className="flex items-center gap-1.5 text-soft">At least <input className="field num w-[84px]" type="number" min={0} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Minimum size in megabytes" /> MB</label>}
        <select className="field" aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value as Category)}><option value="">All categories</option>{LEGEND.map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}</select>
        <select className="field max-w-[220px]" aria-label="Folder" value={where[0] ?? ''} onChange={(e) => setFolder(e.target.value)}><option value="">All folders</option>{folders.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}</select>
        <input className="field w-[190px]" value={ext} onChange={(e) => setExt(e.target.value)} placeholder="Extensions: mp4, iso" aria-label="Extensions" />
        {filtered && <Button kind="ghost" onClick={() => { setPreset('top100'); setCat(''); setExt(''); setFolder(''); }}>Clear filters</Button>}
        {rows.length > 0 && <span className="num ml-auto text-dim">{bytes(shown)} listed, {percent(shown, sizeOf(snap, metric))} of the scan{open ? '' : '. Click a file for details'}</span>}
      </div>
      <div className="flex min-h-0 flex-1">
        {error ? <Failed message={error} /> : !data || (!rows.length && !exact) ? <div className="glass flex min-w-0 flex-1 flex-col p-3"><SkeletonRows rows={20} height={32} /></div> : !rows.length ? <section className="glass min-w-0 flex-1"><Empty title="No file matches" action={filtered ? <Button onClick={() => { setPreset('top100'); setCat(''); setExt(''); setFolder(''); }}>Clear filters</Button> : undefined}>Lower the size or clear a filter.</Empty></section> : (
          <FileTable items={rows} picked={picked} open={open} onPick={(ps, on) => setPicked((s) => togglePaths(s, ps, on))} sort={sort} desc={desc} onSort={(k, d) => { setSort(k); setDesc(d); }} onOpen={(i) => setOpen((o) => (o && key(o) === key(i.path) ? null : i.path))} onLook={(i) => { setOpen(i.path); preview(i.path); }}
            onMenu={(i, x, y) => { setOpen(i.path); setMenu({ path: i.path, isDir: false, x, y, many: chosen.map((c) => c.path) }); }} />
        )}
        <Inspector at={open} onClose={() => setOpen(null)} />
      </div>
      <BulkBar paths={chosen.map((c) => c.path)} source="large" onClear={() => setPicked(new Set())} />
      {menu && <ContextMenu at={menu} onClose={closeMenu} />}
    </Page>
  );
}
