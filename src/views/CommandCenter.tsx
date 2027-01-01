import { CopyCheck, Eye, FolderClock, HardDrive, Orbit, RefreshCw, ScanSearch, Sparkles, Unplug } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { VolumeIcon, volumeKind } from '../components/ScanDialog';
import { Bars, Button, CategoryBar, Empty, Link, Page, Panel, Skeleton, Stat } from '../components/ui';
import { account } from '../lib/account';
import { CATS, LABEL, LEGEND, palette } from '../lib/colors';
import { ago, bytes, count, dateTime, delta, duration, isWhole, percent, plural, rootName, sizeOf } from '../lib/format';
import { useQuery, useTheme } from '../lib/hooks';
import { connected, finished, go, locate, refreshVolumes, selectSnapshot, showInUniverse, startScan, useMetric, useSnapshot, useStore } from '../lib/store';
import type { Category, Snapshot, Volume } from '../lib/types';
import { StorageMap } from '../viz/StorageMap';
import { ScanButton } from './common';

const KIND = { scan: <ScanSearch size={14} />, duplicates: <CopyCheck size={14} />, cleanup: <Sparkles size={14} />, monitor: <Eye size={14} /> } as Record<string, ReactNode>;
const HATCH = 'repeating-linear-gradient(45deg, color-mix(in srgb, var(--dim) 60%, transparent) 0 2px, transparent 2px 6px)';

/** A drive from the history that is not connected now. */
function Away({ s }: { s: Snapshot }) {
  return (
    <article className="glass card grid grid-cols-[minmax(0,1fr)] content-start gap-2.5" data-testid="drive-away">
      <div className="flex items-center gap-2.5">
        <span className="text-dim"><Unplug size={20} /></span>
        <div className="min-w-0 flex-1"><h2 className="truncate text-[15px] leading-tight font-semibold">{s.volume!.label} <span className="font-normal text-dim">was {s.volume!.mount}</span></h2><p className="truncate text-dim">Not connected, {s.volume!.fs}. Scanned {ago(s.finished ?? s.started)}</p></div>
        <Button icon={<Orbit size={14} />} onClick={async () => { await selectSnapshot(s.id); go('universe'); }}>Explore scan</Button>
      </div>
      <p className="num text-soft">{plural(s.files, 'file')}, {bytes(s.allocated)} at that time. Its files can be explored, not opened.</p>
    </article>
  );
}

function Drive({ v, last, busy, count: scans, here }: { v: Volume; last: Snapshot | undefined; busy: boolean; count: number; here: boolean }) {
  const colors = palette(useTheme());
  const a = account(v, last);
  const parts = last ? LEGEND.map((c) => ({ c, n: last.cats[CATS.indexOf(c)]?.allocated ?? 0 })).filter((x) => x.n > 0) : [];
  // Shared data is inside the category totals, so they are scaled to what the files really occupy.
  const k = last && last.allocated ? a.scanned / last.allocated : 0;
  const of = Math.max(a.total, a.scanned + a.free);
  const seg = (id: string, n: number, title: string, background: string) => n / of > 0.0005 && <span key={id} title={title} style={{ width: `${(n / of) * 100}%`, background, minWidth: 2 }} />;
  return (
    <article className="glass card grid grid-cols-[minmax(0,1fr)] gap-2.5" data-testid="drive" data-here={here} style={here ? { borderColor: 'color-mix(in srgb, var(--dim) 55%, transparent)' } : undefined}>
      <div className="flex items-center gap-2.5">
        <span className="text-soft"><VolumeIcon v={v} size={20} /></span>
        <div className="min-w-0 flex-1"><h2 className="truncate text-[15px] leading-tight font-semibold" title={v.label}>{v.label} <span className="font-normal text-dim">{v.mount}</span></h2><p className="truncate text-dim">{volumeKind(v)}, {v.fs}. {last ? `Scanned ${ago(last.finished ?? last.started)}${last.status === 'partial' ? ', some places unreadable' : ''}${scans > 1 ? `, ${scans} scans` : ''}` : 'Not scanned yet'}</p></div>
        <Button icon={last ? <RefreshCw size={14} /> : <ScanSearch size={14} />} disabled={busy} onClick={() => startScan([v.mount])} aria-label={`Scan ${v.label}`} title={last ? 'Scan again' : 'Scan'}>{last ? <span className="max-[1239px]:hidden">Scan again</span> : 'Scan'}</Button>
        {scans > 1 && <Button kind="ghost" icon={<FolderClock size={15} />} aria-label={`Changes on ${v.label}`} title="What changed between scans" onClick={async () => { await selectSnapshot(last!.id); go('timemachine'); }} />}
        {last && <Button kind="solid" icon={<Orbit size={14} />} onClick={async () => { await selectSnapshot(last.id); go('universe'); }}>Explore</Button>}
      </div>
      <div className="flex h-[18px] w-full gap-[2px] overflow-hidden rounded-[6px] bg-raised" role="meter" aria-label={`${percent(v.used, v.total)} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((v.used / v.total) * 100)}>
        {parts.map((p) => seg(p.c, p.n * k, `${LABEL[p.c]}: ${bytes(p.n)}`, colors[p.c]))}
        {last ? seg('unseen', a.unseen, `Not in any scanned file: ${bytes(a.unseen)}`, HATCH) : seg('used', a.used, `Used: ${bytes(a.used)}`, 'var(--solid)')}
      </div>
      <div className="num flex flex-wrap items-baseline gap-x-5 gap-y-0.5 text-soft">
        <span><b className="font-semibold text-text">{bytes(v.used)}</b> used ({percent(v.used, v.total)})</span>
        {last && <span>{bytes(a.scanned)} in scanned files</span>}
        {last && a.unseen > 0 && <span className="flex items-center gap-1.5" title="The system counts this space as used, but it belongs to no file the scan could see. DiskVerse cannot tell why."><i className="size-[9px] rounded-[3px] border border-dim/60" style={{ background: HATCH }} />{bytes(a.unseen)} not in any scanned file</span>}
        {last && a.over > 0 && <span title="Files may have changed between the scan and now">{bytes(a.over)} more than the system reports</span>}
        <span className="ml-auto"><b className="font-semibold text-text">{bytes(v.available)}</b> free of {bytes(v.total)}</span>
      </div>
    </article>
  );
}

export function CommandCenter() {
  const { volumes, snapshots, scan } = useStore();
  const snap = useSnapshot();
  const metric = useMetric();
  const activity = useQuery('activity', undefined);
  // Used space changes while other programs work; look again while this page is in front.
  // Connecting and disconnecting is reported by the engine at once.
  useEffect(() => {
    const t = setInterval(() => document.hasFocus() && refreshVolumes(), 10_000);
    return () => clearInterval(t);
  }, []);
  const done = snapshots.filter(finished);
  const st = snap?.duplicates;
  const top = snap ? [...snap.largest].sort((a, b) => sizeOf(b, metric) - sizeOf(a, metric)).slice(0, 8) : [];
  // Scanned drives that are not plugged in: their scans still work.
  const away = volumes.length ? done.filter((s, i) => isWhole(s) && connected(s, volumes) === false && done.findIndex((x) => x.lineage === s.lineage) === i) : [];
  const drive = snap && volumes.some((v) => v.mount === snap.root);
  const prev = snap && done.find((s) => s.lineage === snap.lineage && s.id < snap.id);
  const plan = useQuery('planner', snap ? { snapshot: snap.id } : null);
  const map = useQuery('tree', snap ? { snapshot: snap.id, path: [], depth: 4, maxNodes: 900, metric, cats: [] } : null);
  const show = (c: Category) => { showInUniverse([], true); useStore.setState({ cats: [c] }); };
  const cats = snap && prev ? CATS.map((c, i) => ({ c, d: sizeOf(snap.cats[i], metric) - sizeOf(prev.cats[i], metric) })).filter((x) => x.d).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 4) : [];
  return (
    <Page title="Command Center" note={`${plural(volumes.length, 'drive')} connected${away.length ? `, ${away.length} away` : ''}`}>
      <div className="scroll -mx-1 flex min-h-0 flex-1 flex-col gap-2.5 px-1 pb-0.5">
        <section aria-label="Drives" className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-2.5">
          {volumes.map((v) => <Drive key={v.id} v={v} last={done.find((s) => isWhole(s) && s.volume?.id === v.id)} count={done.filter((s) => isWhole(s) && s.volume?.id === v.id).length} here={!!snap && isWhole(snap) && snap.volume?.id === v.id} busy={!!scan?.active && scan.root === v.mount} />)}
          {away.map((s) => <Away key={s.lineage} s={s} />)}
          {!volumes.length && <Skeleton className="h-[118px]" />}
        </section>

        {!snap ? (
          <section className="glass min-h-[220px] flex-1">
            <Empty icon={<HardDrive size={30} strokeWidth={1.4} />} title="Drives show how full, a scan shows why" action={<ScanButton />}>Nothing is scanned until you start it.</Empty>
          </section>
        ) : (
          <>
            <section className="glass card shrink-0 max-[1239px]:order-last" aria-label="Current scan">
              {!drive && (
                <div className="mb-2.5 flex items-center gap-2">
                  <div className="min-w-0 flex-1"><h2 className="truncate text-[15px] font-semibold">{rootName(snap.root)}</h2><p className="selectable truncate text-dim" title={snap.root}>{snap.root}, scanned {ago(snap.finished ?? snap.started)}</p></div>
                  <Button icon={<RefreshCw size={14} />} onClick={() => startScan([snap.root])}>Scan again</Button>
                  <Button kind="solid" icon={<Orbit size={14} />} onClick={() => showInUniverse([], true)}>Explore</Button>
                </div>
              )}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-x-5 gap-y-2.5">
                <Stat label="Files" value={count(snap.files)} sub={`${plural(snap.dirs, 'folder')}`} />
                <Stat label="File sizes" value={bytes(snap.logical)} sub={`${bytes(snap.allocated)} on disk`} />
                <Stat label="Shared by hard links" value={snap.hardlinkShared ? bytes(snap.hardlinkShared) : 'None'} sub={snap.hardlinkShared ? 'Stored once, listed several times' : 'Every file has its own data'} />
                <Stat label="Could not be read" value={snap.unread ? count(snap.unread) : 'Nothing'} sub={snap.unread ? <Link onClick={() => go('history')}>See which places</Link> : 'Every folder was readable'} />
                <Stat label="Duplicates" value={!st ? 'Not checked' : plan.data ? bytes(sizeOf(plan.data.confirmed, metric)) : '…'} sub={<Link onClick={() => go('duplicates')}>{st ? plural(st.groups, 'verified group') : 'Find duplicates'}</Link>} />
                <Stat label="Cleanup candidates" value={plan.data ? bytes(sizeOf(plan.data.confirmed, metric) + sizeOf(plan.data.review, metric)) : plan.error ? 'Unknown' : '…'} sub={<Link onClick={() => go('planner')}>{plan.data ? `${plural(plan.data.totalCandidates, 'file')} to look at` : 'Open planner'}</Link>} />
              </div>
            </section>
            {/* The map takes what is left of the window; every other card is as tall as its content. */}
            <div className="grid min-h-[320px] flex-[1_0_auto] grid-cols-2 items-start gap-2.5 min-[1240px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Panel title="Map" note="click an item to select it, double click to open a folder" className="col-span-2 h-[300px] min-[1240px]:col-span-1 min-[1240px]:h-full min-[1240px]:min-h-[320px]" testid="center-map">
                <div className="min-h-0 flex-1">{map.data ? <StorageMap tree={map.data} base={[]} mode="treemap" metric={metric} marked={[]} title={rootName(snap.root)} controls={false} onNavigate={(p) => showInUniverse(p, true)} onPreview={locate} onPick={(p) => p && locate(p)} onSelect={() => {}} /> : <Skeleton className="h-full" />}</div>
              </Panel>
              <div className="grid min-w-0 gap-2.5">
                <Panel title="Largest folders" note={`in ${rootName(snap.root)}`} testid="center-folders">
                  {top.length ? <Bars label="Largest folders" rows={top.map((f) => ({ id: f.name, label: f.name, title: `Open ${f.name}`, value: sizeOf(f, metric), text: bytes(sizeOf(f, metric)), run: () => showInUniverse([f.name], true) }))} />
                    : <p className="py-1 text-soft">This scan has files but no folders at the top level.</p>}
                </Panel>
                {!!activity.data?.length && (
                  <Panel title="Activity" testid="center-activity">
                    {activity.data.slice(0, 5).map((x, i) => <div key={i} className="flex min-h-[27px] items-center gap-2.5" title={x.message}><span className="shrink-0 text-dim">{KIND[x.kind]}</span><span className="min-w-0 flex-1 truncate">{x.message}</span><span className="shrink-0 text-dim">{ago(x.at)}</span></div>)}
                  </Panel>
                )}
              </div>
              <div className="grid min-w-0 gap-2.5">
                <Panel title="By kind" testid="center-kinds"><CategoryBar cats={snap.cats} height={12} onPick={show} /></Panel>
                <Panel title="Since the scan before" testid="center-since" action={<Link onClick={() => go('timemachine')}><span className="inline-flex items-center gap-1.5"><FolderClock size={13} />Time Machine</span></Link>}>
                  {prev ? <>
                    <div className="num text-[19px] leading-tight font-semibold tracking-tight">{sizeOf(snap, metric) === sizeOf(prev, metric) ? 'Same size' : delta(sizeOf(snap, metric) - sizeOf(prev, metric))}</div>
                    <p className="text-soft">Compared with {dateTime(prev.started)}</p>
                    {!!cats.length && <ul className="mt-1.5 grid gap-0.5">{cats.map((x) => <li key={x.c} className="num flex justify-between text-soft"><span>{LABEL[x.c]}</span><span>{delta(x.d)}</span></li>)}</ul>}
                  </> : <p className="text-soft">First scan of this place, done in {duration(snap.durationMs)}. Scan again later and the difference appears here.</p>}
                </Panel>
              </div>
            </div>
          </>
        )}
      </div>
    </Page>
  );
}
