import { ArrowUp, FolderClock, FolderOpen, Orbit } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { List } from '../components/List';
import { Banner, Button, Dot, Empty, Failed, Page, PathText, Segmented, Side, Skeleton, Stat } from '../components/ui';
import { Rows, Title } from '../components/Inspector';
import { LABEL } from '../lib/colors';
import { ago, bytes, count, dateTime, delta, key, percent, plural, rootName, sizeOf } from '../lib/format';
import { useQuery, useSticky } from '../lib/hooks';
import { asScanned, finished, reveal, selectSnapshot, showInUniverse, startScan, useMetric, useSnapshot, useStore } from '../lib/store';
import type { Diff, FileChange, FolderChange, LevelChange, Metric, Path, Snapshot } from '../lib/types';
import { GrowthMap } from '../viz/GrowthMap';
import { thin, Timeline, type Bucket } from '../viz/Timeline';
import { NoScan } from './common';

const DAY = 86_400_000;
type Tab = 'map' | 'folders' | 'files' | 'answers';
const before = (c: { beforeLogical: number; beforeAllocated: number }, m: Metric) => (m === 'logical' ? c.beforeLogical : c.beforeAllocated);
const after = (c: { afterLogical: number; afterAllocated: number }, m: Metric) => (m === 'logical' ? c.afterLogical : c.afterAllocated);

export function TimeMachine() {
  const snap = useSnapshot();
  const { snapshots, diffPair } = useStore();
  const metric = useMetric();
  const [bucket, setBucket] = useState<Bucket>('all');
  const [tab, setTab] = useSticky<Tab>('time.tab', 'map');
  const lineages = useMemo(() => {
    const m = new Map<string, Snapshot[]>();
    for (const s of snapshots.filter(finished).map(asScanned)) m.set(s.lineage, [s, ...(m.get(s.lineage) ?? [])]);
    return m;
  }, [snapshots]);
  const list = useMemo(() => (snap && lineages.get(snap.lineage)) || [], [lineages, snap]);
  const [pair, setPair] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (diffPair && diffPair.every((d) => list.some((l) => l.id === d))) {
      setPair(diffPair);
      useStore.setState({ diffPair: null });
    } else setPair((p) => (p && p.every((d) => list.some((l) => l.id === d)) ? p : list.length > 1 ? [list.at(-2)!.id, list.at(-1)!.id] : null));
  }, [list, diffPair]);
  const { data, error } = useQuery('diff', pair ? { before: pair[0], after: pair[1] } : null);
  const [close, setClose] = useSticky('time.close', true);
  if (!snap) return <NoScan />;
  const shown = thin(list, bucket);
  // A click replaces whichever end of the comparison is closer in time.
  const pick = (id: number) => setPair((p) => {
    if (!p || p.includes(id)) return p;
    const at = (x: number) => list.findIndex((l) => l.id === x);
    const next: [number, number] = Math.abs(at(id) - at(p[0])) < Math.abs(at(id) - at(p[1])) ? [id, p[1]] : [p[0], id];
    return next[0] > next[1] ? [next[1], next[0]] : next;
  });
  const back = (days: number) => {
    const end = list.at(-1)!;
    const start = [...list].reverse().find((l) => end.started - l.started >= days * DAY);
    return start ? () => setPair([start.id, end.id]) : undefined;
  };
  const opt = (id: Bucket, label: string) => ({ id, label });
  const views = [opt('all', 'Every scan'), ...(['day', 'week', 'month'] as const).filter((b) => thin(list, b).length > 1).map((b) => opt(b, { day: 'Daily', week: 'Weekly', month: 'Monthly' }[b]))];
  return (
    <Page title="Storage Time Machine" actions={<>
      {lineages.size > 1 && (
        <select className="field max-w-[260px]" aria-label="Location" value={snap.lineage} onChange={(e) => selectSnapshot(lineages.get(e.target.value)!.at(-1)!.id)}>
          {[...lineages].map(([l, s]) => <option key={l} value={l}>{s.at(-1)!.root} ({plural(s.length, 'scan')})</option>)}
        </select>
      )}
      {list.length > 1 && <Segmented label="Timeline scale" value={close ? 'close' : 'zero'} onChange={(v) => setClose(v === 'close')} options={[{ id: 'close', label: 'Show changes' }, { id: 'zero', label: 'From zero' }]} />}
      {views.length > 1 && <Segmented label="Timeline period" value={bucket} options={views} onChange={setBucket} />}
    </>} note={`${rootName(snap.root)}, ${plural(list.length, 'scan')}`}>
      <section className="glass shrink-0 px-3 pt-2 pb-0.5"><Timeline close={close && shown.length > 1} list={shown} metric={metric} pair={pair} onPick={pick} /></section>
      {!pair ? (
        <Empty icon={<FolderClock size={32} strokeWidth={1.4} />} title="One scan so far" action={<Button kind="solid" onClick={() => startScan([snap.root])}>Scan {rootName(snap.root)} again</Button>}>
          Scan this location again later. DiskVerse then shows which folders and files caused the difference.
        </Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Pick list={list} value={pair[0]} label="From" onChange={(v) => setPair(v < pair[1] ? [v, pair[1]] : [pair[1], v])} skip={pair[1]} />
            <Pick list={list} value={pair[1]} label="To" onChange={(v) => setPair(v > pair[0] ? [pair[0], v] : [v, pair[0]])} skip={pair[0]} />
            <Button onClick={() => setPair([list.at(-2)!.id, list.at(-1)!.id])}>Last two</Button>
            <Button disabled={!back(7)} title={back(7) ? undefined : 'No scan of this place is that old'} onClick={() => back(7)?.()}>A week back</Button>
            <Button disabled={!back(28)} title={back(28) ? undefined : 'No scan of this place is that old'} onClick={() => back(28)?.()}>A month back</Button>
            <div className="ml-auto"><Segmented<Tab> label="Comparison view" value={tab} onChange={setTab} options={[{ id: 'map', label: 'Growth map' }, { id: 'folders', label: 'Folders' }, { id: 'files', label: 'Files' }, { id: 'answers', label: 'Answers' }]} /></div>
          </div>
          {error ? <Failed message={error} /> : !data ? <><Skeleton className="h-[76px] shrink-0" /><Skeleton className="flex-1" /></> : <Comparison key={pair.join()} d={data} tab={tab} metric={metric} />}
        </>
      )}
    </Page>
  );
}

function Pick({ list, value, label, onChange, skip }: { list: Snapshot[]; value: number; label: string; onChange: (v: number) => void; skip: number }) {
  return (
    <label className="flex items-center gap-1.5 text-soft">{label}
      <select className="field num" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[...list].reverse().filter((s) => s.id !== skip).map((s) => <option key={s.id} value={s.id}>{dateTime(s.started)}</option>)}
      </select>
    </label>
  );
}

function Comparison({ d, tab, metric }: { d: Diff; tab: Tab; metric: Metric }) {
  const [a, b] = [sizeOf(d.before, metric), sizeOf(d.after, metric)];
  const { diff } = d;
  const [focus, setFocus] = useState<Change | null>(null);
  const [hover, setHover] = useState<Change | null>(null);
  useEffect(() => { setFocus(null); setHover(null); }, [tab]);
  const t = (x: { count: number; logical: number; allocated: number }) => bytes(sizeOf(x, metric));
  return (
    <>
      <div className="glass grid shrink-0 grid-cols-6 gap-4 px-4 py-2.5" data-testid="diff-summary">
        <Stat label="Difference" value={b === a ? 'None' : delta(b - a)} sub={a ? `${b >= a ? '+' : '−'}${percent(Math.abs(b - a), a)}, ${bytes(a)} to ${bytes(b)}` : ''} />
        <Stat label="Added" value={count(diff.added.count)} sub={`${t(diff.added)}, ${plural(diff.dirsAdded, 'folder')}`} />
        <Stat label="Removed" value={count(diff.removed.count)} sub={`${t(diff.removed)}, ${plural(diff.dirsRemoved, 'folder')}`} />
        <Stat label="Modified" value={count(diff.modified.count)} sub={`${t(diff.modified)} now`} />
        <Stat label="Moved or renamed" value={count(diff.moved.count)} sub={diff.movesChecked ? t(diff.moved) : 'Too many to check'} />
        <Stat label="Not comparable" value={count(diff.unknown.count)} sub={diff.unknown.count ? t(diff.unknown) : 'Both scans saw everything'} />
      </div>
      {diff.unknown.count > 0 && (
        <Banner tone="warn">
          {plural(diff.unknown.count, 'file')} sit in places only one scan could read, such as {diff.unknownPlaces[0]?.path.join(' / ')}. They are not counted as added or removed, but they do affect the total difference.
        </Banner>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          {tab === 'map' && <Growth d={d} metric={metric} focus={focus} onFocus={setFocus} onHover={setHover} />}
          {tab === 'folders' && <Folders d={d} metric={metric} focus={focus} onFocus={setFocus} />}
          {tab === 'files' && <FilesTab d={d} metric={metric} focus={focus} onFocus={setFocus} />}
          {tab === 'answers' && <Answers d={d} metric={metric} />}
        </div>
        {tab !== 'answers' && <ChangePanel d={d} at={hover ?? focus} metric={metric} />}
      </div>
    </>
  );
}

/** One entry in both scans, whichever list it was chosen from. */
interface Change { path: Path; isDir: boolean; state: LevelChange['state'] | 'moved'; from?: Path | null; beforeLogical: number; afterLogical: number; beforeAllocated: number; afterAllocated: number }
const STATE: Record<Change['state'], string> = { same: 'No change', changed: 'Changed', added: 'New', removed: 'Removed', unknown: 'Not comparable: only one scan could read it', moved: 'Moved or renamed' };

function ChangePanel({ d, at, metric }: { d: Diff; at: Change | null; metric: Metric }) {
  const root: Change = { path: [], isDir: true, state: 'changed', beforeLogical: d.before.logical, afterLogical: d.after.logical, beforeAllocated: d.before.allocated, afterAllocated: d.after.allocated };
  const c = at ?? root;
  const [x, y] = [before(c, metric), after(c, metric)];
  const top = Math.max(x, y, 1);
  const gone = c.state === 'removed' || (c.state === 'unknown' && !y);
  const abs = [(gone ? d.before : d.after).root.replace(/[\\/]$/, ''), ...c.path].join('/');
  return (
    <Side id="change" width={292} min={250} max={440} label="Change details" testid="change-panel">
      <div className="scroll grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-3.5 p-4">
        <Title name={c.path.at(-1) ?? rootName(d.after.root)} location={abs} dir={c.isDir} />
        <div><div className="num text-[25px] leading-none font-semibold tracking-[-0.025em]">{c.state === 'unknown' ? 'Unknown' : y === x ? 'No change' : delta(y - x)}</div>
          {x > 0 && y !== x && c.state !== 'unknown' && <div className="num mt-1 text-soft">{percent(Math.abs(y - x), x)} {y > x ? 'larger' : 'smaller'}</div>}</div>
        <div className="grid gap-1.5" aria-hidden>
          {([['Then', x, d.before.started], ['Now', y, d.after.started]] as const).map(([l, v, t]) => <div key={l} title={dateTime(t)} className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-2"><span className="text-dim">{l}</span><span className="h-[9px]"><span className={`block h-full rounded-r-[4px] ${l === 'Now' ? 'bg-solid' : 'bg-dim/70'}`} style={{ width: `${(v / top) * 100}%` }} /></span><span className="num">{bytes(v)}</span></div>)}
        </div>
        <Rows rows={[
          ['Change', c.path.length ? STATE[c.state] : 'Whole scan'],
          ['File sizes', `${bytes(c.beforeLogical)} to ${bytes(c.afterLogical)}`], ['Space on disk', `${bytes(c.beforeAllocated)} to ${bytes(c.afterAllocated)}`],
          !!c.from && ['Was', c.from.join(' / ')],
        ]} />
        <div className="grid gap-1.5">
          <Button icon={<Orbit size={14} />} onClick={() => openAt(d, c.path, c.isDir, gone)}>{gone ? 'Show in the older scan' : 'Show on the map'}</Button>
          {!gone && <Button icon={<FolderOpen size={14} />} onClick={async () => { await selectSnapshot(d.after.id); reveal(c.path); }}>Show in the file manager</Button>}
        </div>
        {!at && <p className="text-dim">Point at or choose an entry to compare its two sizes.</p>}
      </div>
    </Side>
  );
}

/** Opens a folder in the newer scan, or in the older one when it no longer exists. */
async function openAt(d: Diff, path: Path, isDir: boolean, gone: boolean) {
  await selectSnapshot(gone ? d.before.id : d.after.id);
  showInUniverse(path, isDir);
}

type Pickable = { d: Diff; metric: Metric; focus: Change | null; onFocus: (c: Change | null) => void };
function Growth({ d, metric, focus, onFocus, onHover }: Pickable & { onHover: (c: Change | null) => void }) {
  const [path, setPath] = useState<Path>([]);
  const q = useQuery('diffLevel', { before: d.before.id, after: d.after.id, path }, true);
  const error = q.error;
  const data = q.data && { rows: q.data, path: q.of!.path };
  const gone = !!data?.rows.length && data.rows.every((r) => r.state === 'removed');
  return (
    <section className="glass flex h-full flex-col gap-2 p-2.5" aria-label="Growth map">
      <div className="flex items-center gap-2">
        <Button kind="ghost" icon={<ArrowUp size={14} />} aria-label="Parent folder" disabled={!path.length} onClick={() => { setPath(path.slice(0, -1)); onFocus(null); onHover(null); }} />
        <span className="min-w-0 flex-1 truncate font-medium" title={[rootName(d.after.root), ...path].join(' / ')}>{[rootName(d.after.root), ...path].join(' / ')}</span>
        <span className="flex items-center gap-1.5 text-soft"><i className="size-[10px] rounded-[3px] bg-[#338ced]" />Shrank<i className="ml-2 size-[10px] rounded-[3px] border border-dim/50 bg-raised" />Same<i className="ml-2 size-[10px] rounded-[3px] bg-[#e76624]" />Grew</span>
        <Button icon={<Orbit size={14} />} onClick={() => openAt(d, path, true, gone)}>Explore this folder</Button>
      </div>
      <div className="min-h-0 flex-1">
        {error ? <Failed message={error} /> : !data ? <Skeleton className="h-full" /> : !data.rows.length ? <Empty title="Empty in both scans" /> : (
          <GrowthMap rows={data.rows} metric={metric} onHover={onHover} chosen={focus ? key(focus.path) : undefined} onOpen={(p, isDir) => {
            onFocus(data.rows.find((x) => key(x.path) === key(p)) ?? null);
            if (isDir) setPath(p);
          }} />
        )}
      </div>
    </section>
  );
}

function Folders({ d, metric, focus, onFocus }: Pickable) {
  const [which, set] = useState<'growing' | 'shrinking' | 'newFolders' | 'removedFolders' | 'unknownPlaces'>('growing');
  const rows = d.diff[which];
  return (
    <section className="glass flex h-full flex-col gap-1.5 p-2.5">
      <Segmented label="Folder ranking" value={which} onChange={set} options={[
        { id: 'growing', label: 'Growing' }, { id: 'shrinking', label: 'Shrinking' }, { id: 'newFolders', label: 'New' }, { id: 'removedFolders', label: 'Removed' }, { id: 'unknownPlaces', label: 'Not comparable' },
      ]} />
      <div className="flex gap-3 px-2.5 pt-1 text-dim"><span className="flex-1">Folder</span><span className="w-[92px] text-right">Before</span><span className="w-[92px] text-right">After</span><span className="w-[100px] text-right">Change</span><span className="w-[70px] text-right">Percent</span></div>
      {!rows.length ? <Empty title="None in this comparison" /> : (
        <List<FolderChange> plain items={rows} height={34} label="Folders" render={(r) => {
          const [x, y] = [before(r, metric), after(r, metric)];
          return (
            <button type="button" aria-selected={!!focus && key(focus.path) === key(r.path)} className="row h-[33px] w-full gap-3 px-2.5 text-left" title={`${r.path.join(' / ')}\nDouble click to show on the map`} onClick={() => onFocus({ ...r, isDir: true })} onDoubleClick={() => openAt(d, r.path, true, r.state === 'removed' || (which === 'unknownPlaces' && !y))}>
              <PathText path={r.path} className="flex-1" />
              <span className="num w-[92px] text-right text-soft">{bytes(x)}</span><span className="num w-[92px] text-right text-soft">{bytes(y)}</span>
              <span className="num w-[100px] text-right font-medium">{which === 'unknownPlaces' ? 'Unknown' : delta(y - x)}</span><span className="num w-[70px] text-right text-soft">{x && which !== 'unknownPlaces' ? percent(Math.abs(y - x), x) : r.state === 'added' ? 'New' : ''}</span>
            </button>
          );
        }} />
      )}
    </section>
  );
}

const KINDS = { addedFiles: 'added', removedFiles: 'removed', modifiedFiles: 'changed', movedFiles: 'moved' } as const;
function FilesTab({ d, metric, focus, onFocus }: Pickable) {
  const [which, set] = useState<'addedFiles' | 'removedFiles' | 'modifiedFiles' | 'movedFiles'>('addedFiles');
  const [order, setOrder] = useState<'up' | 'down'>('up');
  const total = { addedFiles: d.diff.added, removedFiles: d.diff.removed, modifiedFiles: d.diff.modified, movedFiles: d.diff.moved }[which].count;
  const rows = useMemo(() => {
    const l = [...d.diff[which]];
    if (which === 'modifiedFiles') l.sort((a, b) => (order === 'up' ? -1 : 1) * (after(a, metric) - before(a, metric) - after(b, metric) + before(b, metric)));
    return l;
  }, [d, which, order, metric]);
  return (
    <section className="glass flex h-full flex-col gap-1.5 p-2.5">
      <div className="flex items-center gap-2">
        <Segmented label="Kind of change" value={which} onChange={set} options={[{ id: 'addedFiles', label: 'Added' }, { id: 'removedFiles', label: 'Removed' }, { id: 'modifiedFiles', label: 'Modified' }, { id: 'movedFiles', label: 'Moved or renamed' }]} />
        {which === 'modifiedFiles' && <Segmented label="Order" value={order} onChange={setOrder} options={[{ id: 'up', label: 'Largest increase' }, { id: 'down', label: 'Largest decrease' }]} />}
        <span className="num ml-auto text-dim">{total > rows.length ? `Largest ${count(rows.length)} of ${count(total)}` : plural(total, 'file')}</span>
      </div>
      {!rows.length ? <Empty title="None in this comparison" /> : (
        <List<FileChange> plain items={rows} height={36} label="Files" render={(f) => (
          <button type="button" aria-selected={!!focus && key(focus.path) === key(f.path)} className="row h-[35px] w-full gap-3 px-2.5 text-left" title={`${f.path.join(' / ')}\nDouble click to show on the map`} onClick={() => onFocus({ ...f, isDir: false, state: KINDS[which] })} onDoubleClick={() => openAt(d, f.path, false, which === 'removedFiles')}>
            <Dot cat={f.cat} />
            <span className="min-w-0 flex-1 truncate"><span className="font-medium">{f.path.at(-1)}</span><span className="text-dim">  {f.from ? `was ${f.from.join(' / ')}` : f.path.slice(0, -1).join(' / ')}</span></span>
            <span className="num w-[190px] text-right text-soft">{which === 'modifiedFiles' ? `${bytes(before(f, metric))} to ${bytes(after(f, metric))}` : ''}</span>
            <span className="num w-[90px] text-right font-medium">{which === 'modifiedFiles' ? delta(after(f, metric) - before(f, metric)) : bytes(which === 'removedFiles' ? before(f, metric) : after(f, metric))}</span>
          </button>
        )} />
      )}
    </section>
  );
}

function Answers({ d, metric }: { d: Diff; metric: Metric }) {
  const { diff } = d;
  const days = (d.after.started - d.before.started) / DAY;
  const top = diff.growing.find((g) => g.path.length === 1);
  const cats = diff.cats.map((c) => ({ cat: c.cat, by: sizeOf(c.after, metric) - sizeOf(c.before, metric) })).filter((c) => c.by).sort((a, b) => b.by - a.by);
  const fast = [...diff.growing].filter((g) => before(g, metric) > 0).sort((a, b) => after(b, metric) / before(b, metric) - after(a, metric) / before(a, metric))[0];
  const Q = ({ q, children, path, gone }: { q: string; children: React.ReactNode; path?: Path; gone?: boolean }) => (
    <div className="grid grid-cols-[1fr_auto] items-start gap-3 border-b border-line py-3 last:border-0">
      <div><h3 className="font-semibold">{q}</h3><p className="mt-0.5 text-soft">{children}</p></div>
      {path && <Button onClick={() => openAt(d, path, true, !!gone)}>Explore</Button>}
    </div>
  );
  return (
    <section className="glass scroll h-full px-4 py-1" aria-label="Answers">
      <Q q="Which folder gained the most?" path={top?.path}>{top ? <>{top.path[0]} went from {bytes(before(top, metric))} to {bytes(after(top, metric))}, {delta(after(top, metric) - before(top, metric))}.</> : 'No folder grew.'}</Q>
      <Q q="What is behind that growth?" path={diff.driver?.path}>{diff.driver ? <>Most of it is in {diff.driver.path.join(' / ')}: {delta(after(diff.driver, metric) - before(diff.driver, metric))}.</> : 'Nothing to explain.'}</Q>
      <Q q="Which existing folder grew the fastest?" path={fast?.path}>{fast ? <>{fast.path.join(' / ')} grew by {percent(after(fast, metric) - before(fast, metric), before(fast, metric))}{days >= 1 && `, about ${bytes((after(fast, metric) - before(fast, metric)) / days)} per day`}.</> : 'No existing folder grew.'}</Q>
      <Q q="Which files were added?">{diff.added.count ? <>{plural(diff.added.count, 'file')}, {bytes(sizeOf(diff.added, metric))}. The largest is {diff.addedFiles[0].path.join(' / ')} at {bytes(after(diff.addedFiles[0], metric))}.</> : 'None.'}</Q>
      <Q q="How much did Downloads change?" path={d.downloads?.path}>{d.downloads ? <>{d.downloads.after === d.downloads.before ? 'It takes up the same space.' : `${delta(d.downloads.after - d.downloads.before)} on disk, now ${bytes(d.downloads.after)}.`}</> : 'This scan has no Downloads folder near its top level.'}</Q>
      <Q q="Which kinds of files are changing?">
        {cats.length ? <span className="mt-1 flex flex-wrap gap-x-5 gap-y-1">{cats.map((c) => <span key={c.cat} className="num inline-flex items-center gap-1.5"><Dot cat={c.cat} />{LABEL[c.cat]} {delta(c.by)}</span>)}</span> : 'No category changed size.'}
      </Q>
      <p className="py-3 text-dim">Computed from the scans of {dateTime(d.before.started)} and {dateTime(d.after.started)} ({ago(d.after.started)}). Scans are moments in time: changes in between that cancelled out are not visible.</p>
    </section>
  );
}
