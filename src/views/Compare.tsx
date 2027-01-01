import { ArrowLeftRight, ArrowUp, Columns2, Folder, FolderSearch } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { List } from '../components/List';
import { Banner, Button, CategoryBar, Dot, Empty, Failed, Link, Modal, Page, Panel, Presence, Segmented, Skeleton, SkeletonRows } from '../components/ui';
import { ago, bytes, count, dateTime, delta, key, parent, plural, scanName, sizeOf } from '../lib/format';
import { useDebounced, useQuery } from '../lib/hooks';
import { finished, go, locate, selectSnapshot, useMetric, useSnapshot, useStore, type Side2 } from '../lib/store';
import type { LevelChange, Path, Snapshot } from '../lib/types';
import { StorageMap } from '../viz/StorageMap';
import { NoScan } from './common';

type Show = 'all' | 'removed' | 'added' | 'changed' | 'same';
const WORD: Record<LevelChange['state'], string> = { same: 'Same', changed: 'Different', removed: 'Only left', added: 'Only right', unknown: 'Not readable' };
const nameOf = (s: Side2 | null, list: Snapshot[]) => { const snap = list.find((x) => x.id === s?.snapshot); return !s || !snap ? '' : s.path.at(-1) ?? scanName(snap); };

export function Compare() {
  const snap = useSnapshot();
  const { snapshots, versus } = useStore();
  const [choosing, setChoosing] = useState<'a' | 'b' | null>(null);
  const a = versus.a && snapshots.some((s) => s.id === versus.a!.snapshot) ? versus.a : null;
  const b = versus.b && snapshots.some((s) => s.id === versus.b!.snapshot) ? versus.b : null;
  const put = (side: 'a' | 'b', v: Side2 | null) => useStore.setState({ versus: { a, b, [side]: v } });
  if (!snap) return <NoScan />;
  return (
    <Page title="Compare folders" note="Two folders or drives side by side" actions={a && b ? <Button icon={<ArrowLeftRight size={14} />} onClick={() => useStore.setState({ versus: { a: b, b: a } })}>Swap sides</Button> : undefined}>
      <div className="grid shrink-0 grid-cols-2 gap-2.5">
        {(['a', 'b'] as const).map((k) => {
          const v = k === 'a' ? a : b;
          const s = snapshots.find((x) => x.id === v?.snapshot);
          return (
            <section key={k} className="glass flex items-center gap-3 px-4 py-2.5" aria-label={k === 'a' ? 'Left side' : 'Right side'} data-testid={`side-${k}`}>
              <Folder size={18} className="shrink-0 text-soft" />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[15px] leading-tight font-semibold">{v ? nameOf(v, snapshots) : k === 'a' ? 'Choose the left side' : 'Choose the right side'}</h2>
                <p className="truncate text-dim" title={v?.path.join(' / ')}>{s ? `${[scanName(s), ...parent(v!.path)].join(' / ')}, scanned ${ago(s.finished ?? s.started)}` : 'A folder or a whole drive from any scan'}</p>
              </div>
              <Button icon={<FolderSearch size={14} />} onClick={() => setChoosing(k)}>{v ? 'Change' : 'Choose'}</Button>
            </section>
          );
        })}
      </div>
      {a && b ? <Result key={`${a.snapshot}|${key(a.path)}|${b.snapshot}|${key(b.path)}`} a={a} b={b} /> : (
        <section className="glass"><Empty icon={<Columns2 size={30} strokeWidth={1.4} />} title="Pick two places">See what both contain, what only one has, and where the sizes differ. Useful for backups, copies on a USB stick, or two versions of a project.</Empty></section>
      )}
      <Presence>{choosing && <Choose start={(choosing === 'a' ? a : b) ?? { snapshot: snap.id, path: [] }} onClose={() => setChoosing(null)} onPick={(v) => { put(choosing, v); setChoosing(null); }} />}</Presence>
    </Page>
  );
}

function Result({ a, b }: { a: Side2; b: Side2 }) {
  const metric = useMetric();
  const snapshots = useStore((s) => s.snapshots);
  const pair = { snapshot: a.snapshot, a: a.path, b: b.path, other: b.snapshot };
  const sum = useQuery('compareFolders', pair);
  const [at, setAt] = useState<Path>([]);
  const [show, setShow] = useState<Show>('all');
  const [hot, setHot] = useState<string | null>(null);
  const level = useQuery('compareLevel', { ...pair, path: at }, true);
  const infoA = useQuery('inspect', { snapshot: a.snapshot, path: a.path });
  const infoB = useQuery('inspect', { snapshot: b.snapshot, path: b.path });
  const names = (() => {
    const [x, y] = [nameOf(a, snapshots), nameOf(b, snapshots)];
    if (x !== y) return [x, y];
    const where = (s: Side2) => { const n = snapshots.find((z) => z.id === s.snapshot)!; return a.snapshot === b.snapshot ? s.path.slice(-2).join(' / ') : `${x} on ${n.volume?.label ?? scanName(n)}`; };
    const [p, q] = [where(a), where(b)];
    return p === q ? [`${x} (left)`, `${x} (right)`] : [p, q];
  })();
  const c = sum.data;
  const size = (x: LevelChange, right: boolean) => (metric === 'logical' ? (right ? x.afterLogical : x.beforeLogical) : right ? x.afterAllocated : x.beforeAllocated);
  const rows = useMemo(() => (level.data ?? []).filter((x) => show === 'all' || x.state === show), [level.data, show]);
  if (sum.error) return <section className="glass"><Failed message={sum.error} /></section>;
  // Opens a file or folder of one side in the Universe, with its drive and scan.
  const visit = async (s: Side2, rel: Path) => { await selectSnapshot(s.snapshot); locate([...s.path, ...rel]); };
  const parts: [string, number, string][] = c ? [['Same in both', c.same, 'var(--solid)'], ['Different', c.different, 'var(--soft)'], [`Only in ${names[0]}`, c.onlyA.count, 'var(--dim)'], [`Only in ${names[1]}`, c.onlyB.count, 'color-mix(in srgb, var(--dim) 50%, transparent)']] : [];
  return (
    <div className="scroll -mx-1 flex min-h-0 flex-1 flex-col gap-2.5 px-1 pb-0.5" data-testid="comparison">
      <section className="glass card shrink-0" aria-label="Contents in common">
        {!c ? <Skeleton className="h-[86px]" /> : (
          <>
            <div className="flex h-[10px] gap-[2px] overflow-hidden rounded-[4px]" aria-hidden>{parts.map(([l, n, bg]) => n > 0 && <span key={l} title={`${l}: ${plural(n, 'file')}`} className="basis-0" style={{ flexGrow: n, minWidth: 3, background: bg }} />)}</div>
            <dl className="num mt-2 grid grid-cols-4 gap-4">
              {parts.map(([l, n, bg], i) => <div key={l} className="min-w-0"><dt className="flex items-center gap-1.5 text-dim"><i className="size-[9px] shrink-0 rounded-[3px]" style={{ background: bg }} /><span className="truncate" title={l}>{l}</span></dt><dd className="font-semibold">{plural(n, 'file')}{i > 1 && `, ${bytes(sizeOf(i === 2 ? c.onlyA : c.onlyB, metric))}`}</dd></div>)}
            </dl>
            <p className="mt-2 text-soft">Files match by location, size and date. {c.oneScan
              ? c.duplicatesChecked ? c.sharedGroups ? `${plural(c.sharedGroups, 'file')} with identical content in both, ${bytes(c.sharedBytes)}, verified byte for byte.` : 'The duplicate search found no content that is in both.' : <>To compare contents, <Link onClick={() => go('duplicates')}>search for duplicates</Link>.</>
              : 'These are two scans, so contents were not compared byte for byte.'}</p>
          </>
        )}
      </section>
      <div className="grid shrink-0 grid-cols-2 gap-2.5">
        {([[a, infoA, false], [b, infoB, true]] as const).map(([s, q, right], i) => (
          <Panel key={i} title={names[i]} note={q.data ? `${bytes(sizeOf(q.data.item, metric))}, ${plural(q.data.item.files, 'file')} in ${plural(q.data.item.dirs, 'folder')}` : ''} testid={`map-${right ? 'b' : 'a'}`}>
            <div className="h-[210px]"><Half side={s} at={at} hot={hot} onOpen={setAt} onHot={setHot} onVisit={(p) => visit(s, p)} /></div>
            {q.data?.cats && <div className="mt-2.5"><CategoryBar cats={q.data.cats} columns={2} /></div>}
          </Panel>
        ))}
      </div>
      <section className="glass flex shrink-0 flex-col p-2" aria-label="Contents">
        <div className="flex flex-wrap items-center gap-2 px-1.5 pb-1.5">
          <Button kind="ghost" icon={<ArrowUp size={15} />} aria-label="Parent folder" disabled={!at.length} onClick={() => setAt(parent(at))} />
          <nav className="flex min-w-0 flex-1 items-center overflow-hidden" aria-label="Folder in both sides">
            {['Both sides', ...at].map((n, i) => <span key={i} className="flex min-w-0 items-center">{i > 0 && <span className="text-dim">/</span>}<button type="button" onClick={() => setAt(at.slice(0, i))} className={`truncate rounded-[6px] px-1.5 py-1 hover:bg-hover ${i === at.length ? 'font-semibold' : 'text-soft'}`}>{n}</button></span>)}
          </nav>
          <Segmented<Show> label="Entries shown" value={show} onChange={setShow} options={[{ id: 'all', label: 'All' }, { id: 'changed', label: 'Different' }, { id: 'removed', label: 'Only left' }, { id: 'added', label: 'Only right' }, { id: 'same', label: 'Same' }]} />
        </div>
        <div className="flex items-center gap-3 px-2.5 py-1 text-[12px] text-dim"><span className="flex-1">Name</span><span className="w-[96px]">State</span><span className="w-[92px] truncate text-right" title={names[0]}>{names[0]}</span><span className="w-[92px] truncate text-right" title={names[1]}>{names[1]}</span><span className="w-[92px] text-right">Difference</span></div>
        {level.error ? <Failed message={level.error} /> : !level.data ? <SkeletonRows rows={6} /> : !rows.length ? <p className="px-2.5 py-3 text-soft">{show === 'all' ? 'Both are empty here.' : 'Nothing here is in this state.'}</p> : (
          <div className="flex max-h-[420px] flex-col"><List fit items={rows} height={34} label="Entries in both folders" render={(x) => {
            const [l, r] = [size(x, false), size(x, true)];
            const rel = [...at, x.name];
            const openIt = () => (x.isDir && x.state !== 'removed' && x.state !== 'added' ? setAt(rel) : visit(x.state === 'added' ? b : a, rel));
            return (
              <div role="option" tabIndex={0} aria-selected={hot === key(rel)} data-state={x.state} title={x.isDir ? 'Double click to open on both sides' : 'Double click to show it on the map'} className="row h-[33px] cursor-default gap-3 px-2.5"
                onClick={() => setHot(hot === key(rel) ? null : key(rel))} onDoubleClick={openIt} onKeyDown={(e) => e.key === 'Enter' && openIt()}>
                <span className="flex min-w-0 flex-1 items-center gap-2"><Dot cat={x.cat} /><span className={`truncate ${x.isDir ? 'font-medium' : ''}`}>{x.name}{x.isDir && <span className="text-dim"> /</span>}</span></span>
                <span className="w-[96px] text-soft">{WORD[x.state]}</span>
                <span className="num w-[92px] text-right">{x.state === 'added' ? '–' : bytes(l)}</span><span className="num w-[92px] text-right">{x.state === 'removed' ? '–' : bytes(r)}</span>
                <span className="num w-[92px] text-right text-soft">{r === l ? '–' : delta(r - l)}</span>
              </div>
            );
          }} /></div>
        )}
      </section>
      {c && (!!c.largestOnlyA.length || !!c.largestOnlyB.length) && (
        <div className="grid shrink-0 grid-cols-2 items-start gap-2.5">
          {([[c.largestOnlyA, a, names[0]], [c.largestOnlyB, b, names[1]]] as const).map(([files, s, n], i) => (
            <Panel key={i} title={`Largest files only in ${n}`}>
              {!files.length ? <p className="text-soft">None.</p> : files.map((f) => <button key={key(f.path)} type="button" title={f.path.join(' / ')} className="row -mx-1.5 h-[27px] w-[calc(100%+12px)] gap-2 px-1.5" onClick={() => visit(s, f.path)}><Dot cat={f.cat} /><span className="min-w-0 flex-1 truncate text-left">{f.path.join(' / ')}</span><span className="num text-soft">{bytes(metric === 'logical' ? Math.max(f.beforeLogical, f.afterLogical) : Math.max(f.beforeAllocated, f.afterAllocated))}</span></button>)}
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}

/** One side's map. Opening or selecting something does the same on the other side. */
function Half({ side, at, hot, onOpen, onHot, onVisit }: { side: Side2; at: Path; hot: string | null; onOpen: (p: Path) => void; onHot: (k: string | null) => void; onVisit: (p: Path) => void }) {
  const metric = useMetric();
  const path = [...side.path, ...at];
  const { data, error, of } = useQuery('tree', { snapshot: side.snapshot, path, depth: 3, maxNodes: 600, metric, cats: [] }, true);
  const rel = (p: Path) => p.slice(side.path.length);
  const marked = useMemo(() => (hot ? [[...side.path, ...hot.split('/')]] : []), [hot, side.path]);
  if (error) return <div className="grid h-full place-items-center text-soft">This side has no such folder.</div>;
  if (!data) return <Skeleton className="h-full" />;
  if (!data.children?.length) return <div className="grid h-full place-items-center text-soft">Empty.</div>;
  return <StorageMap tree={data} base={of!.path} mode="treemap" metric={metric} marked={marked} title={of!.path.at(-1) ?? 'Whole scan'} controls={false} onUp={() => at.length && onOpen(parent(at))}
    onPick={(p) => onHot(p && key(rel(p)) !== hot ? key(rel(p)) : null)} onSelect={(p) => p && onHot(key(rel(p)))} onNavigate={(p) => onOpen(rel(p))} onPreview={(p) => onVisit(rel(p))} />;
}

function Choose({ start, onClose, onPick }: { start: Side2; onClose: () => void; onPick: (s: Side2) => void }) {
  const metric = useMetric();
  const list = useStore((s) => s.snapshots).filter(finished);
  const [at, setAt] = useState(start);
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 120);
  useEffect(() => setQ(''), [at]);
  const { data, error } = useQuery('children', { snapshot: at.snapshot, path: at.path, sort: 'size', desc: true, metric, filter: term, limit: 500 }, true);
  const dirs = data?.items.filter((i) => i.isDir);
  const snap = list.find((s) => s.id === at.snapshot)!;
  return (
    <Modal title="Choose a folder" width={620} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="solid" onClick={() => onPick(at)}>Use {at.path.at(-1) ?? scanName(snap)}</Button></>}>
      <div className="grid gap-2">
        <label className="grid gap-1 text-soft">Scan
          <select className="field" value={at.snapshot} onChange={(e) => setAt({ snapshot: Number(e.target.value), path: [] })}>
            {list.map((s) => <option key={s.id} value={s.id}>{scanName(s)}, {dateTime(s.started)} ({count(s.files)} files)</option>)}
          </select>
        </label>
        <div className="flex items-center gap-1.5">
          <Button kind="ghost" icon={<ArrowUp size={15} />} aria-label="Parent folder" disabled={!at.path.length} onClick={() => setAt({ ...at, path: parent(at.path) })} />
          <span className="min-w-0 flex-1 truncate font-medium" title={at.path.join(' / ')}>{[scanName(snap), ...at.path].slice(-3).join(' / ')}</span>
          <input className="field w-[170px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a folder here" aria-label="Find a folder here" />
        </div>
        <div className="flex h-[300px] rounded-[10px] border border-line p-1">
          {error ? <Failed message={error} /> : !dirs ? <SkeletonRows /> : !dirs.length ? <Empty title="No folders here">Use this one, or go back up.</Empty> : (
            <List items={dirs} height={34} label="Folders" render={(i) => (
              <button type="button" role="option" aria-selected={false} className="row h-[33px] w-full gap-2 px-2.5 text-left" onClick={() => setAt({ ...at, path: i.path })}><Folder size={15} className="shrink-0 text-soft" /><span className="min-w-0 flex-1 truncate">{i.name}</span><span className="num text-soft">{bytes(sizeOf(i, metric))}</span></button>
            )} />
          )}
        </div>
        <Banner>Click a folder to go into it. The button below takes the folder you are in.</Banner>
      </div>
    </Modal>
  );
}
