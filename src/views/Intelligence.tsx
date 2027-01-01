import { CopyCheck, EyeOff, FileDown, Hourglass, PieChart, TrendingUp } from 'lucide-react';
import { useMemo } from 'react';
import { Bars, Button, CategoryBar, Dot, Empty, Failed, Link, Page, Panel, Segmented, Skeleton, SkeletonRows } from '../components/ui';
import { CATS, LABEL, LEGEND, palette } from '../lib/colors';
import { bytes, count, date, dateTime, delta, key, percent, plural, rootName, sizeOf } from '../lib/format';
import { useQuery, useSticky, useTheme } from '../lib/hooks';
import { finished, go, selectSnapshot, showInUniverse, useMetric, useSnapshot, useStore } from '../lib/store';
import type { Insight, Snapshot } from '../lib/types';
import { Ages } from './Ages';
import { NoScan } from './common';

const ICON = { size: <PieChart size={17} />, growth: <TrendingUp size={17} />, duplicates: <CopyCheck size={17} />, age: <Hourglass size={17} />, limits: <EyeOff size={17} /> };
const OPEN = { universe: 'Explore folder', large: 'See large files', planner: 'Review candidates', duplicates: 'See duplicates', timemachine: 'See what changed', history: 'See scan details' };

function Finding({ i }: { i: Insight }) {
  const metric = useMetric();
  const run = () => (i.view === 'universe' && i.path ? showInUniverse(i.path, true) : go(i.view));
  return (
    <article className="glass grid grid-cols-[18px_minmax(0,1fr)] content-start gap-x-3 px-4 py-3" data-testid={`insight-${i.id}`}>
      <span className="mt-0.5 text-soft">{ICON[i.kind]}</span>
      <div className="min-w-0">
        <h2 className="wrap text-[14px] leading-snug font-semibold" title={i.path?.join(' / ')}>{i.title}</h2>
        <p className="wrap mt-0.5 text-soft">{i.detail}</p>
        {!!i.evidence.length && (
          <ul className="mt-1.5">
            {i.evidence.map((e) => (
              <li key={key(e.path)}>
                <button type="button" className="row -mx-1.5 h-[26px] w-[calc(100%+12px)] gap-2 px-1.5 text-left" title={e.path.join(' / ')} onClick={() => showInUniverse(e.path, e.isDir)}>
                  <Dot cat={e.cat} /><span className="min-w-0 flex-1 truncate">{e.name}</span><span className="num shrink-0 text-soft">{bytes(sizeOf(e, metric))}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="num mt-1.5 flex justify-between gap-3 text-dim"><Link onClick={run}>{OPEN[i.view]}</Link>{i.share !== null && <span>{i.share.toFixed(i.share >= 10 ? 0 : 1)}% of the scan</span>}</div>
      </div>
    </article>
  );
}

/** Each scan as one column. The heights are real scan totals; nothing is filled in between. */
function Trend({ list, current }: { list: Snapshot[]; current: number }) {
  const metric = useMetric();
  const colors = palette(useTheme());
  const top = Math.max(1, ...list.map((s) => sizeOf(s, metric)));
  return (
    <div className="flex h-[190px] items-end gap-1.5" data-testid="category-trend">
      {list.map((s) => (
        <button key={s.id} type="button" title={`${dateTime(s.started)}: ${bytes(sizeOf(s, metric))}\n${LEGEND.filter((c) => sizeOf(s.cats[CATS.indexOf(c)], metric) > 0).map((c) => `${LABEL[c]} ${bytes(sizeOf(s.cats[CATS.indexOf(c)], metric))}`).join('\n')}`}
          aria-label={`Scan from ${dateTime(s.started)}, ${bytes(sizeOf(s, metric))}`} aria-pressed={s.id === current} onClick={() => selectSnapshot(s.id)} className="group flex h-full min-w-0 max-w-[76px] flex-1 flex-col justify-end gap-1">
          <span className="flex w-full flex-col-reverse gap-px overflow-hidden rounded-[4px] opacity-75 group-hover:opacity-100 group-aria-pressed:opacity-100" style={{ height: `calc(${(sizeOf(s, metric) / top) * 100}% - 20px)`, minHeight: 6 }}>
            {LEGEND.map((c) => { const n = sizeOf(s.cats[CATS.indexOf(c)], metric); return n > 0 && <span key={c} style={{ flexGrow: n, flexBasis: 0, background: colors[c] }} />; })}
          </span>
          <span className="truncate text-center text-[11px] text-dim group-aria-pressed:font-semibold group-aria-pressed:text-text">{date(s.started).replace(/,? \d{4}$/, '')}</span>
        </button>
      ))}
    </div>
  );
}

export function Intelligence() {
  const snap = useSnapshot();
  const metric = useMetric();
  const { dup, snapshots } = useStore();
  const [tab, setTab] = useSticky<'findings' | 'ages'>('intelligence.tab', 'findings');
  const id = snap ? { snapshot: snap.id } : null;
  const found = useQuery('insights', id);
  const stats = useQuery('analytics', id);
  const history = useMemo(() => (snap ? snapshots.filter((s) => finished(s) && s.lineage === snap.lineage).sort((a, b) => a.id - b.id).slice(-12) : []), [snap, snapshots]);
  const at = history.findIndex((s) => s.id === snap?.id);
  const prev = at > 0 ? history[at - 1] : null;
  const diff = useQuery('diff', prev && snap ? { before: prev.id, after: snap.id } : null);
  if (!snap) return <NoScan />;
  const a = stats.data;
  const bar = (b: { label: string; count: number; logical: number; allocated: number }, run?: () => void) => ({ id: b.label, label: b.label, value: sizeOf(b, metric), text: bytes(sizeOf(b, metric)), note: count(b.count), title: `${plural(b.count, 'file')}, ${bytes(b.logical)} file size, ${bytes(b.allocated)} on disk`, run });
  const large = (f: { ext?: string; preset?: string }) => () => { useStore.setState({ largeFilter: f }); go('large'); };
  const sizePreset = ['top500', 'top500', '100', '1g', '1g'];
  const wait = (rows: number) => (stats.error ? <p className="text-soft">{stats.error}</p> : <SkeletonRows rows={rows} height={20} />);
  const change = (g: { beforeLogical: number; afterLogical: number; beforeAllocated: number; afterAllocated: number }) => (metric === 'logical' ? g.afterLogical - g.beforeLogical : g.afterAllocated - g.beforeAllocated);
  const grow = (diff.data?.diff.growing ?? []).filter((g) => change(g) > 0).slice(0, 7);
  return (
    <Page title="Intelligence" note={`Calculated from the scan of ${rootName(snap.root)}: ${plural(snap.files, 'file')}`}
      actions={<><Segmented label="Intelligence section" value={tab} onChange={setTab} options={[{ id: 'findings', label: 'Findings' }, { id: 'ages', label: 'Age of files' }]} /><Button icon={<FileDown size={14} />} onClick={() => useStore.setState({ dialog: 'report' })}>Export report</Button></>}>
      {tab === 'ages' ? <Ages snap={snap} /> : <div className="scroll -mx-1 min-h-0 flex-1 px-1 pb-0.5">
        <div className="-mb-2.5 columns-[330px] gap-2.5 [&>*]:mb-2.5 [&>*]:break-inside-avoid" aria-label="Findings">
          {found.error ? <Failed message={found.error} /> : !found.data ? Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-[170px]" />) : (
            <>
              {!found.data.length && <section className="glass"><Empty title="Nothing stands out">No single folder, category or file dominates this scan.</Empty></section>}
              {found.data.map((i) => <Finding key={i.id} i={i} />)}
            </>
          )}
        </div>
        <div className="mt-2.5 -mb-2.5 columns-2 gap-2.5 min-[1240px]:columns-3 [&>*]:mb-2.5 [&>*]:break-inside-avoid">
          <Panel title="Storage by kind" note="click one to see where it is"><CategoryBar cats={snap.cats} height={12} onPick={(c) => { showInUniverse([], true); useStore.setState({ cats: [c] }); }} /></Panel>
          <Panel title="Kinds over time" note={history.length > 1 ? `last ${plural(history.length, 'scan')}, click one to open it` : undefined} testid="trend">
            {history.length > 1 ? <Trend list={history} current={snap.id} /> : <p className="text-soft">Needs at least two scans of the same place. Scan {rootName(snap.root)} again later to start a trend.</p>}
          </Panel>
          <Panel title="Fastest growing folders" note={prev ? `since ${dateTime(prev.started)}` : undefined} testid="growth-ranking">
            {!prev ? <p className="text-soft">Appears after a second scan of this place.</p> : diff.error ? <p className="text-soft">{diff.error}</p> : !diff.data ? <SkeletonRows rows={5} height={20} /> : !grow.length ? <p className="text-soft">No folder grew.</p>
              : <Bars label="Growing folders" labelWidth="52%" rows={grow.map((g) => ({ id: key(g.path), label: g.path.slice(-2).join(' / '), title: g.path.join(' / '), value: change(g), text: delta(change(g)), run: () => showInUniverse(g.path, true) }))} />}
          </Panel>
          <Panel title="Age of larger files" note="by last change on this disk" testid="age-chart" action={<Link onClick={() => setTab('ages')}>Explore by date</Link>}>
            {!a ? wait(6) : <>
              <Bars label="File age" rows={a.ages.map((b) => bar(b, b.count ? () => setTab('ages') : undefined))} />
              {a.undated.count > 0 && <p className="mt-1.5 text-soft">Not included: {plural(a.undated.count, 'file')} ({bytes(sizeOf(a.undated, metric))}) with a placeholder date such as 1980.</p>}
              {a.carriedOver > 0 && <p className="mt-1 text-dim">Files copied here with an older date count from the day they arrived ({count(a.carriedOver)}).</p>}
            </>}
          </Panel>
          <Panel title="Size of larger files" testid="size-chart">{!a ? wait(5) : <Bars label="File sizes" rows={a.sizes.map((b, i) => bar(b, b.count ? large({ preset: sizePreset[i] }) : undefined))} />}</Panel>
          <Panel title="File types" note="that use the most space" testid="type-chart">{!a ? wait(8) : <Bars label="File types" labelWidth="26%" rows={a.extensions.slice(0, 9).map((b) => bar(b, b.label.startsWith('.') ? large({ ext: b.label.slice(1), preset: 'top500' }) : undefined))} />}</Panel>
          <Panel title="Where duplicates sit" note="extra copies only" testid="duplicate-places">
            {!snap.duplicates ? <p className="text-soft">{dup?.active ? 'The duplicate search is still running.' : <>Not searched yet. <Link onClick={() => go('duplicates')}>Open Duplicate Finder</Link></>}</p> : !a ? wait(5) : !a.duplicatePlaces.length ? <p className="text-soft">No extra copies were found.</p>
              : <Bars label="Duplicate locations" labelWidth="46%" rows={a.duplicatePlaces.slice(0, 8).map((p) => ({ id: key(p.path), label: p.path.slice(-2).join(' / ') || 'Top level', title: p.path.join(' / '), value: p.allocated, text: bytes(p.allocated), note: plural(p.copies, 'copy', 'copies'), run: () => go('duplicates') }))} />}
          </Panel>
        </div>
        {a && <p className="px-1 pt-2 text-dim">Ages, sizes and types cover the {plural(a.covered.count, 'file')} of {bytes(a.threshold)} or more: {percent(sizeOf(a.covered, metric), sizeOf(snap, metric))} of all scanned bytes.</p>}
      </div>}
    </Page>
  );
}
