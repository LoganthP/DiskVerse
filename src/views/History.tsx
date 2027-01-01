import { Download, FolderClock, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Line, List } from '../components/List';
import { Banner, Button, CategoryBar, Empty, Failed, Modal, Page, Presence, Segmented, Side, Skeleton, Stat } from '../components/ui';
import { bytes, count, dateTime, delta, duration, isWhole, plural, rootName, scanName, sizeOf } from '../lib/format';
import { useLoad, useSticky } from '../lib/hooks';
import { asScanned, attempt, connected, finished, go, selectSnapshot, showInUniverse, toast, useMetric, useStore } from '../lib/store';
import { call, isDesktop, pickSave } from '../lib/transport';
import type { Snapshot } from '../lib/types';
import { NoScan, SavePath } from './common';
import { CleanupLog } from './Planner';

const STATUS: Record<Snapshot['status'], string> = { complete: 'Complete', partial: 'Partly readable', cancelled: 'Cancelled', interrupted: 'Interrupted', failed: 'Failed' };
const ISSUE: Record<string, string> = {
  permission: 'Access denied', vanished: 'Disappeared during the scan', unreadable: 'Read errors', excluded: 'Excluded by you',
  otherVolume: 'Other drives mounted inside', cloud: 'Online-only folders', cloudFile: 'Online-only files',
};

export function History() {
  const { snapshots: all, current } = useStore();
  const snapshots = useMemo(() => all.map(asScanned), [all]);
  const [tab, setTab] = useState<'scans' | 'cleanups'>('scans');
  const [open, setOpen] = useState<number | null>(current ?? snapshots[0]?.id ?? null);
  useEffect(() => { if (!snapshots.some((s) => s.id === open)) setOpen(snapshots[0]?.id ?? null); }, [snapshots, open]);
  const volumes = useStore((s) => s.volumes);
  const [place, setPlace] = useSticky('history.place', '');
  const places = useMemo(() => [...new Map(snapshots.map((s) => [s.lineage, s])).values()], [snapshots]);
  const list = useMemo(() => snapshots.filter((s) => !place || s.lineage === place), [snapshots, place]);
  const at = list.find((s) => s.id === open) ?? list[0];
  /** Only against an earlier scan of the same place: anything else would not be growth. */
  const change = (s: Snapshot) => {
    const prev = snapshots.find((x) => finished(x) && x.lineage === s.lineage && x.id < s.id);
    return !prev ? 'First' : prev.allocated === s.allocated ? 'Same' : delta(s.allocated - prev.allocated);
  };
  if (!snapshots.length && tab === 'scans') return <NoScan />;
  return (
    <Page title="History" note={plural(snapshots.length, 'scan')} actions={<>{tab === 'scans' && places.length > 1 && <select className="field max-w-[260px]" aria-label="Place" value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Every place</option>{places.map((s) => <option key={s.lineage} value={s.lineage}>{scanName(s)}</option>)}</select>}<Segmented label="History section" value={tab} onChange={setTab} options={[{ id: 'scans', label: 'Scans' }, { id: 'cleanups', label: 'Cleanups' }]} /></>}>
      {tab === 'cleanups' ? <CleanupLog /> : (
        <div className="flex min-h-0 flex-1">
          <section className="glass flex max-h-full min-w-0 flex-1 flex-col self-start p-2" data-testid="scan-list">
            <div className="flex gap-3 px-3 py-1.5 text-dim"><span className="min-w-0 flex-1">Place</span><span className="w-[148px]">When</span><span className="hidden w-[104px] min-[1240px]:block">Result</span><span className="hidden w-[74px] text-right min-[1160px]:block">Files</span><span className="hidden w-[70px] text-right min-[1240px]:block">Folders</span><span className="w-[74px] text-right">On disk</span><span className="w-[82px] text-right">Change</span><span className="hidden w-[64px] text-right min-[1240px]:block">Took</span></div>
            <List fit items={list} height={46} label="Scans" render={(s) => (
              <Line tabIndex={0} aria-selected={at?.id === s.id} className="row h-[45px] cursor-default gap-3 px-3" onClick={() => setOpen(s.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(s.id)}>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{scanName(s)}</span><span className="block truncate text-[12px] text-dim" title={s.root}>{isWhole(s) ? 'Whole drive' : 'Folder'}{s.status !== 'complete' && `, ${STATUS[s.status].toLowerCase()}`}, {s.root}{s.volume && `, ${s.volume.fs}`}{connected(s, volumes) === false && ', not connected'}</span></span>
                <span className="num w-[148px]">{dateTime(s.started)}</span><span className="hidden w-[104px] text-soft min-[1240px]:block">{STATUS[s.status]}</span>
                {finished(s) ? <><span className="num hidden w-[74px] text-right text-soft min-[1160px]:block">{count(s.files)}</span><span className="num hidden w-[70px] text-right text-soft min-[1240px]:block">{count(s.dirs)}</span><span className="num w-[74px] text-right font-medium">{bytes(s.allocated)}</span><span className="num w-[82px] text-right text-soft" title="Compared with the scan of the same place before it">{change(s)}</span><span className="num hidden w-[64px] text-right text-soft min-[1240px]:block">{duration(s.durationMs)}</span></> : <span className="min-w-0 flex-1 truncate text-right text-dim" title={s.error ?? ''}>{s.error}</span>}
              </Line>
            )} />
          </section>
          {at && <Detail key={at.id} s={at} />}
        </div>
      )}
    </Page>
  );
}

function Detail({ s }: { s: Snapshot }) {
  const metric = useMetric();
  const trash = useStore((x) => x.boot?.trash ?? 'Trash');
  const snapshots = useStore((x) => x.snapshots);
  const prev = snapshots.find((x) => finished(x) && x.lineage === s.lineage && x.id < s.id);
  const [ask, setAsk] = useState<null | 'delete' | 'export'>(null);
  const [kind, setKind] = useState<string | null>(null);
  const issues = useLoad(() => (kind ? call('issues', { id: s.id, kind }) : null), [kind]);
  const total = Object.values(s.issueCounts).reduce((a, b) => a + b, 0);
  const name = `diskverse-${rootName(s.root).replace(/[^\w-]+/g, '') || 'scan'}-${new Date(s.started).toISOString().slice(0, 10)}.csv`;
  const save = async (target: string | null) => {
    if (!target) return;
    const r = await attempt(() => call('snapshotExport', { id: s.id, target }));
    if (r) toast('ok', `${count(r.rows)} entries exported to ${target}`);
  };
  return (
    <Side id="scan" fit width={330} min={280} max={480} label="Scan details" testid="scan-detail">
      <div className="scroll grid min-h-0 flex-initial grid-cols-[minmax(0,1fr)] content-start gap-3.5 p-4">
        <div><h2 className="truncate text-[15px] font-semibold">{scanName(s)}</h2><p className="selectable wrap text-dim">{s.root}</p><p className="text-soft">{dateTime(s.started)}{finished(s) && `, took ${duration(s.durationMs)}`}{s.volume && `. ${isWhole(s) ? 'Whole drive' : 'One folder'}, ${s.volume.fs}`}</p></div>
        {!finished(s) ? <Banner tone="warn">{s.error ?? STATUS[s.status]}. No contents were saved.</Banner> : (
          <>
            <div className="grid grid-cols-2 gap-3"><Stat label="On disk" value={bytes(s.allocated)} /><Stat label="File sizes" value={bytes(s.logical)} /><Stat label="Files" value={count(s.files)} /><Stat label="Folders" value={count(s.dirs)} /></div>
            <p className="text-soft">{plural(s.links, 'link')} listed but not followed.{s.hardlinkShared > 0 && ` ${bytes(s.hardlinkShared)} is counted more than once because several names share the same data.`}{s.duplicates && ` ${plural(s.duplicates.groups, 'duplicate group')} verified.`}{s.stale > 0 && ` ${plural(s.stale, 'file')} moved to the ${trash} since; this page shows the scan as it was.`}</p>
            <div className="grid grid-cols-2 gap-1.5">
              <Button onClick={async () => { await selectSnapshot(s.id); showInUniverse([], true); }}>Explore</Button>
              <Button icon={<FolderClock size={14} />} disabled={!prev} onClick={async () => { await selectSnapshot(s.id); useStore.setState({ diffPair: [prev!.id, s.id] }); go('timemachine'); }}>Compare</Button>
              <Button icon={<Download size={14} />} onClick={async () => (isDesktop ? save((await attempt(() => pickSave(name, [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }, { name: 'JSON Lines', extensions: ['jsonl'] }]))) ?? null) : setAsk('export'))}>Export</Button>
              <Button kind="danger" icon={<Trash2 size={14} />} onClick={() => setAsk('delete')}>Delete</Button>
            </div>
            <div>
              <h3 className="mb-1 font-semibold">{total ? 'Skipped or noted' : 'Nothing was skipped'}</h3>
              {Object.entries(s.issueCounts).map(([k, n]) => <button key={k} type="button" className="row -mx-2 h-[30px] w-[calc(100%+16px)] justify-between px-2" onClick={() => setKind(k)}><span>{ISSUE[k] ?? k}</span><span className="num text-soft">{count(n)}</span></button>)}
            </div>
            {!!s.largest.length && <div><h3 className="mb-1 font-semibold">Largest folders</h3>{s.largest.slice(0, 5).map((f) => <div key={f.name} className="flex justify-between py-[3px]"><span className="min-w-0 truncate" title={f.name}>{f.name}</span><span className="num shrink-0 pl-3 text-soft">{bytes(sizeOf(f, metric))}</span></div>)}</div>}
            <CategoryBar cats={s.cats} />
          </>
        )}
        {!finished(s) && <Button kind="danger" icon={<Trash2 size={14} />} onClick={() => setAsk('delete')}>Delete entry</Button>}
      </div>
      <Presence>
        {ask === 'delete' && (
          <Modal title="Delete this scan?" width={440} onClose={() => setAsk(null)} footer={<><Button data-autofocus onClick={() => setAsk(null)}>Keep scan</Button><Button kind="danger" onClick={async () => { await attempt(() => call('snapshotDelete', { id: s.id })); setAsk(null); }}>Delete scan</Button></>}>
            <p className="text-soft">This removes the snapshot of {s.root} from {dateTime(s.started)} from DiskVerse. It cannot be restored. Your files are not touched, and other scans stay complete.</p>
          </Modal>
        )}
        {ask === 'export' && <SavePath title="Export scan" name={name} hint="Full path, ending in .csv or .jsonl" onClose={() => setAsk(null)} onSave={(t) => { setAsk(null); save(t); }} />}
        {kind && (
          <Modal title={ISSUE[kind] ?? kind} width={700} onClose={() => setKind(null)}>
            {issues.error ? <Failed message={issues.error} /> : !issues.data ? <Skeleton className="h-[300px]" /> : !issues.data.length ? <Empty title="None" /> : (
              <><div className="flex h-[380px]"><List plain items={issues.data} height={42} label="Locations" render={(i) => <div className="px-1 py-1"><div className="selectable truncate" title={i.path}>{i.path}</div><div className="truncate text-dim">{i.message}</div></div>} /></div>
                {s.issueCounts[kind] > issues.data.length && <p className="pt-2 text-dim">First {count(issues.data.length)} of {count(s.issueCounts[kind])}</p>}</>
            )}
          </Modal>
        )}
      </Presence>
    </Side>
  );
}
