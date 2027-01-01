import { Ban, CircleAlert, CircleCheck, Copy, File, Folder, FolderOpen, ListChecks, LoaderCircle, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { bytes, count, delta, itemsText, key, plural } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { absolute, attempt, copy, openReview, revealAll, startScan, useStore } from '../lib/store';
import { call } from '../lib/transport';
import type { CleanupPlanItem, CleanupReport, Path } from '../lib/types';
import { Line, List } from './List';
import { Banner, Button, Check2, Failed, Modal, Skeleton, Stat } from './ui';

/** Last step before files move: everything shown here was checked on disk a moment ago. */
export function CleanupDialog({ paths: initial }: { paths: Path[] }) {
  const { settings, current, cleaning, boot } = useStore();
  const [paths, setPaths] = useState(initial);
  const [round, setRound] = useState(0);
  const [caution, setCaution] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<CleanupReport | null>(null);
  const { data: plan, error } = useLoad(() => (report ? null : call('cleanupPrepare', { snapshot: current!, paths })), [paths, round]);
  // Checks of a plan nobody waits for any more end on the disk too.
  useEffect(() => () => { call('cleanupCancel').catch(() => {}); }, []);
  const close = useCallback(() => { if (!busy) useStore.setState((s) => ({ cleanup: null, revision: s.revision + 1 })); }, [busy]);
  const bin = boot?.trash ?? 'Trash';

  if (report) {
    const failed = report.items.filter((i) => !i.moved);
    const change = report.freeBefore !== null && report.freeAfter !== null ? report.freeAfter - report.freeBefore : null;
    return (
      <Modal title={report.failed ? (report.moved ? 'Partly done' : 'Nothing was moved') : `Moved to ${bin}`} onClose={close} width={640}
        footer={<>
          {failed.length > 0 && <Button icon={<RotateCcw size={14} />} onClick={() => { setPaths(failed.map((f) => f.path)); setReport(null); setRound((r) => r + 1); }}>Check the rest again</Button>}
          {failed.length > 0 && <Button icon={<ListChecks size={14} />} onClick={() => { close(); openReview(failed[0].path); }}>Open review</Button>}
          {report.moved > 0 && <Button onClick={() => { close(); const s = useStore.getState().snapshots.find((x) => x.id === current); if (s) startScan([s.root]); }}>Scan again</Button>}
          <Button kind="solid" onClick={close}>Done</Button>
        </>}>
        <div className="grid gap-3" data-testid="cleanup-report">
          <div className="grid grid-cols-4 gap-4">
            <Stat label={`Moved to ${bin}`} value={itemsText(report.moved - report.folders, report.folders)} sub={report.moved ? `${report.folders ? `${plural(report.files, 'file')} in all, ` : ''}${bytes(report.logical)}` : ''} />
            <Stat label="Not moved" value={plural(report.failed, 'item')} sub={report.failed ? 'Still in place' : ''} />
            <Stat label="Deleted for good" value="None" sub="DiskVerse never does" />
            <Stat label="Free space" value={change === null ? 'Unknown' : Math.abs(change) < 1024 * 1024 ? 'Unchanged' : delta(change)} sub={report.freeAfter === null ? '' : `${bytes(report.freeAfter)} free now`} />
          </div>
          {report.moved > 0 && <Banner>You can restore everything from the {bin}. It keeps using about {bytes(report.allocated)} there until you empty it, so free space does not change yet.</Banner>}
          {failed.length > 0 && <p className="text-soft">What could not be moved waits in your review list.</p>}
          {failed.map((f) => (
            <div key={key(f.path)} className="flex gap-2.5"><CircleAlert size={15} className="mt-0.5 shrink-0 text-bad" /><div className="min-w-0"><div className="font-medium break-all">{absolute(f.path)}</div><div className="text-soft">{f.error}</div></div></div>
          ))}
          {failed.length > 0 && <ByHand paths={failed.map((f) => f.path)} />}
        </div>
      </Modal>
    );
  }
  const need = plan ? settings.confirmTyped && typed.trim().toLowerCase() !== 'move' : true;
  const stuck = plan?.items.filter((i) => i.state === 'noBin' || i.state === 'locked' || i.state === 'unavailable') ?? [];
  const none = !!plan && !plan.bin.available;
  const run = async () => {
    // A second click while the first one works must not start anything.
    if (busy) return;
    setBusy(true);
    const r = await attempt(() => call('cleanupExecute', { token: plan!.token, acknowledgeCaution: caution }));
    setBusy(false);
    if (!r) return setRound((n) => n + 1);
    setReport(r);
    const rest = r.items.filter((i) => !i.moved).map((i) => i.path);
    if (rest.length) await call('queueAdd', { snapshot: r.snapshotId, paths: rest, source: 'retry' }).catch(() => {});
  };
  return (
    <Modal title={none ? `This drive has no ${bin}` : plan?.items.length === 1 ? `Move this ${plan.items[0].isDir ? 'folder' : 'file'} to the ${bin}?` : `Move to the ${bin}?`} onClose={close} width={760}
      footer={<>
        {plan && !none && settings.confirmTyped && <input className="field mr-auto w-[220px]" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type “move” to confirm" aria-label="Type move to confirm" />}
        <Button kind={none ? 'solid' : undefined} onClick={close} disabled={busy}>Keep {plan?.items.length === 1 ? 'it' : 'everything'}</Button>
        {!none && <Button kind="solid" busy={busy} disabled={!plan?.ready || need || (plan.caution > 0 && !caution)} onClick={run}>
          {cleaning ? `Moving ${cleaning.done} of ${cleaning.total}` : plan && plan.ready !== 1 ? `Move ${count(plan.ready)} to ${bin}` : `Move to ${bin}`}
        </Button>}
      </>}>
      {error ? <Failed message={error} /> : !plan ? (
        <div className="grid gap-3" role="status"><p className="flex items-center gap-2 text-soft"><LoaderCircle size={15} className="spin" />Checking on disk what is there now. Large folders take a moment; closing this stops it.</p><Skeleton className="h-[230px]" /></div>
      ) : (
        <div className="grid gap-3" data-testid="cleanup-plan" data-bin={plan.bin.available}>
          {none && <Banner tone="warn">{plan.binNote} DiskVerse only moves files that can be restored, so it leaves these alone.</Banner>}
          {!none && <div className="grid grid-cols-4 gap-4">
            <Stat label="To move" value={itemsText(plan.ready - plan.folders, plan.folders)} sub={[plan.folders && `${plural(plan.files, 'file')} in all`, plan.blocked && `${plural(plan.blocked, 'item')} blocked`].filter(Boolean).join(', ')} />
            <Stat label="File sizes" value={bytes(plan.logical)} />
            <Stat label="Space on disk" value={bytes(plan.allocated)} sub="Estimate" />
            <Stat label="Goes to" value={<span className="text-[16px]">{plan.destination}</span>} sub={plan.volume ? `of ${plan.volume.label} (${plan.volume.mount}), restorable` : 'Restorable'} />
          </div>}
          {plan.inside > 0 && <p className="text-soft">{plural(plan.inside, 'selected item')} {plan.inside === 1 ? 'is' : 'are'} inside a selected folder and {plan.inside === 1 ? 'moves' : 'move'} with it, counted once.</p>}
          {plan.folders > 0 && <p><b className="font-semibold">A folder moves with everything in it.</b> <span className="text-soft">{plural(plan.folders, 'folder')} with {plural(plan.items.filter((i) => i.isDir && i.state === 'ready').reduce((a, i) => a + i.files, 0), 'file')} and {plural(plan.items.filter((i) => i.isDir && i.state === 'ready').reduce((a, i) => a + i.dirs, 0), 'subfolder')}, counted on disk just now.</span></p>}
          <div className="flex max-h-[270px] flex-col rounded-[10px] border border-line p-1"><List fit items={plan.items} height={56} label="Affected items" render={(i) => <Row i={i} onReview={async () => { await attempt(() => call('queueReview', { snapshot: current!, path: i.path })); setRound((r) => r + 1); }} />} /></div>
          {stuck.length > 0 && <ByHand paths={stuck.map((i) => i.path)} why={none} />}
          {plan.ready > 0 && <p className="text-soft">Space is freed only when you empty the {plan.destination}. Each item is checked once more right before it moves; anything that changed stays.</p>}
          {plan.caution > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5"><Check2 on={caution} onChange={() => setCaution(!caution)} label="I checked the items that need care" />
              <span onClick={() => setCaution(!caution)}><b className="font-semibold">I checked the {plural(plan.caution, 'item')} that may belong to an application.</b> Programs can stop working without their files.</span></label>
          )}
        </div>
      )}
    </Modal>
  );
}

/** For items DiskVerse will not or cannot move: the way to look at them and decide yourself. */
function ByHand({ paths, why }: { paths: Path[]; why?: boolean }) {
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="by-hand">
      <p className="min-w-[240px] flex-1 text-soft">{why ? `To keep a way back, copy them to a drive that has a ${bin} first. You can also delete them yourself in the file manager, where that is final on this drive.` : 'You can look at what stays and decide there.'}</p>
      <Button icon={<FolderOpen size={14} />} onClick={() => revealAll(paths)}>{paths.length > 1 ? 'Show them in the file manager' : 'Show it in the file manager'}</Button>
      <Button icon={<Copy size={14} />} onClick={() => copy(paths.map(absolute).join('\n'))}>{paths.length > 1 ? 'Copy paths' : 'Copy path'}</Button>
    </div>
  );
}

function Row({ i, onReview }: { i: CleanupPlanItem; onReview: () => void }) {
  const ok = i.state === 'ready';
  return (
    <Line className="flex h-[54px] items-center gap-3 px-2.5" data-state={i.state} aria-selected={ok}>
      {ok ? <CircleCheck size={16} className={`shrink-0 ${i.level === 'caution' ? 'text-warn' : 'text-good'}`} /> : <Ban size={16} className="shrink-0 text-bad" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">{i.isDir ? <Folder size={14} className="shrink-0 text-soft" /> : <File size={14} className="shrink-0 text-soft" />}<span className="truncate font-medium" title={absolute(i.path)}>{i.path.at(-1)}</span>{i.isDir && <span className="num shrink-0 text-dim">{plural(i.files, 'file')}, {plural(i.dirs, 'folder')}</span>}</div>
        <div className="truncate text-soft" title={i.note ? `${i.note}\n${absolute(i.path)}` : absolute(i.path)}>{i.note ? `${i.state === 'noBin' ? 'Stays, it could not be restored' : i.note}. ` : i.duplicate ? 'Verified duplicate, another copy stays. ' : ''}<span className="text-dim">{absolute(i.path)}</span></div>
      </div>
      {i.state === 'changed' && <Button onClick={onReview}>Use current version</Button>}
      <span className="num shrink-0 text-right" title={`${bytes(i.allocated)} on disk`}>{bytes(i.logical)}</span>
    </Line>
  );
}
