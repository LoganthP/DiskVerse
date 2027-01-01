import { Ban, CircleAlert, CircleCheck, Copy, FolderOpen, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { bytes, delta, key, plural } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { absolute, attempt, copy, revealAll, startScan, useStore } from '../lib/store';
import { call } from '../lib/transport';
import type { CleanupPlanItem, CleanupReport, Path } from '../lib/types';
import { List } from './List';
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
  const close = () => { if (!busy) useStore.setState((s) => ({ cleanup: null, revision: s.revision + 1 })); };
  const bin = boot?.trash ?? 'Trash';

  if (report) {
    const failed = report.items.filter((i) => !i.moved);
    const change = report.freeBefore !== null && report.freeAfter !== null ? report.freeAfter - report.freeBefore : null;
    return (
      <Modal title={report.failed ? (report.moved ? 'Partly done' : 'Nothing was moved') : `Moved to ${bin}`} onClose={close} width={640}
        footer={<>
          {failed.length > 0 && <Button icon={<RotateCcw size={14} />} onClick={() => { setPaths(failed.map((f) => f.path)); setReport(null); setRound((r) => r + 1); }}>Check the rest again</Button>}
          {report.moved > 0 && <Button onClick={() => { close(); const s = useStore.getState().snapshots.find((x) => x.id === current); if (s) startScan([s.root]); }}>Scan again</Button>}
          <Button kind="solid" onClick={close}>Done</Button>
        </>}>
        <div className="grid gap-3" data-testid="cleanup-report">
          <div className="grid grid-cols-4 gap-4">
            <Stat label={`Moved to ${bin}`} value={plural(report.moved, 'file')} sub={report.moved ? `${bytes(report.logical)} file size` : ''} />
            <Stat label="Not moved" value={plural(report.failed, 'file')} sub={report.failed ? 'Still in place' : ''} />
            <Stat label="Deleted for good" value="None" sub="DiskVerse never does" />
            <Stat label="Free space" value={change === null ? 'Unknown' : Math.abs(change) < 1024 * 1024 ? 'Unchanged' : delta(change)} sub={report.freeAfter === null ? '' : `${bytes(report.freeAfter)} free now`} />
          </div>
          {report.moved > 0 && <Banner>You can restore the files from the {bin}. They keep using about {bytes(report.allocated)} until you empty it.</Banner>}
          {failed.map((f) => (
            <div key={key(f.path)} className="flex gap-2.5"><CircleAlert size={15} className="mt-0.5 shrink-0 text-bad" /><div className="min-w-0"><div className="font-medium break-all">{absolute(f.path)}</div><div className="text-soft">{f.error}</div></div></div>
          ))}
          {failed.length > 0 && <ByHand paths={failed.map((f) => f.path)} />}
        </div>
      </Modal>
    );
  }
  const folders = new Set(plan?.items.filter((i) => i.state === 'ready').map((i) => i.location)).size;
  const need = plan ? settings.confirmTyped && typed.trim().toLowerCase() !== 'move' : true;
  const stuck = plan?.items.filter((i) => i.state === 'noBin' || i.state === 'locked' || i.state === 'unavailable') ?? [];
  const none = !!plan && !plan.bin.available;
  const run = async () => {
    // A second click while the first one works must not start anything.
    if (busy) return;
    setBusy(true);
    const r = await attempt(() => call('cleanupExecute', { token: plan!.token, acknowledgeCaution: caution }));
    setBusy(false);
    r ? setReport(r) : setRound((n) => n + 1);
  };
  return (
    <Modal title={none ? `This drive has no ${bin}` : 'Review before moving'} onClose={close} width={760}
      footer={<>
        {plan && !none && settings.confirmTyped && <input className="field mr-auto w-[220px]" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type “move” to confirm" aria-label="Type move to confirm" />}
        <Button kind={none ? 'solid' : undefined} onClick={close} disabled={busy}>Keep files</Button>
        {!none && <Button kind="solid" busy={busy} disabled={!plan?.ready || need || (plan.caution > 0 && !caution)} onClick={run}>
          {cleaning ? `Moving ${cleaning.done} of ${cleaning.total}` : `Move ${plan?.ready ?? 0} to ${bin}`}
        </Button>}
      </>}>
      {error ? <Failed message={error} /> : !plan ? <Skeleton className="h-[300px]" /> : (
        <div className="grid gap-3" data-testid="cleanup-plan" data-bin={plan.bin.available}>
          {none && <Banner tone="warn">{plan.binNote} DiskVerse only moves files that can be restored, so it leaves these alone.</Banner>}
          {!none && <div className="grid grid-cols-4 gap-4">
            <Stat label="Files" value={plan.ready} sub={plan.blocked ? `${plan.blocked} blocked` : `in ${plural(folders, 'folder')}`} />
            <Stat label="File sizes" value={bytes(plan.logical)} />
            <Stat label="Space on disk" value={bytes(plan.allocated)} sub="Estimate" />
            <Stat label="Goes to" value={<span className="text-[16px]">{plan.destination}</span>} sub={plan.volume ? `of ${plan.volume.label} (${plan.volume.mount}), restorable` : 'Restorable'} />
          </div>}
          <div className="flex max-h-[270px] flex-col rounded-[10px] border border-line p-1"><List fit items={plan.items} height={54} label="Affected files" render={(i) => <Row i={i} onReview={async () => { await attempt(() => call('queueReview', { snapshot: current!, path: i.path })); setRound((r) => r + 1); }} />} /></div>
          {stuck.length > 0 && <ByHand paths={stuck.map((i) => i.path)} why={none} />}
          {plan.ready > 0 && <p className="text-soft">Space is freed only when you empty the {plan.destination}. Each file is checked once more right before it moves; anything that changed stays.</p>}
          {plan.caution > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5"><Check2 on={caution} onChange={() => setCaution(!caution)} label="I checked the files that need care" />
              <span onClick={() => setCaution(!caution)}><b className="font-semibold">I checked the {plural(plan.caution, 'file')} that may belong to an application.</b> Programs can stop working without their files.</span></label>
          )}
        </div>
      )}
    </Modal>
  );
}

/** For files DiskVerse will not or cannot move: the way to look at them and decide yourself. */
function ByHand({ paths, why }: { paths: Path[]; why?: boolean }) {
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="by-hand">
      <p className="min-w-[240px] flex-1 text-soft">{why ? `To keep a way back, copy them to a drive that has a ${bin} first. You can also delete them yourself in the file manager, where that is final on this drive.` : 'You can look at the files that stay and decide there.'}</p>
      <Button icon={<FolderOpen size={14} />} onClick={() => revealAll(paths)}>{paths.length > 1 ? 'Show them in the file manager' : 'Show it in the file manager'}</Button>
      <Button icon={<Copy size={14} />} onClick={() => copy(paths.map(absolute).join('\n'))}>{paths.length > 1 ? 'Copy paths' : 'Copy path'}</Button>
    </div>
  );
}

function Row({ i, onReview }: { i: CleanupPlanItem; onReview: () => void }) {
  const ok = i.state === 'ready';
  return (
    <div className="flex h-[52px] items-center gap-3 px-2.5" data-state={i.state}>
      {ok ? <CircleCheck size={16} className={`shrink-0 ${i.level === 'caution' ? 'text-warn' : 'text-good'}`} /> : <Ban size={16} className="shrink-0 text-bad" />}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium" title={i.path.join(' / ')}>{i.path.at(-1)}</div>
        <div className="truncate text-soft" title={i.note ? `${i.note}\n${i.location}` : i.location}>{i.note ? `${i.state === 'noBin' ? 'Stays, it could not be restored' : i.note}. ` : i.duplicate ? 'Verified duplicate, another copy stays. ' : ''}<span className="text-dim">{i.location}</span></div>
      </div>
      {i.state === 'changed' && <Button onClick={onReview}>Use current version</Button>}
      <span className="num shrink-0 text-right">{bytes(i.logical)}</span>
    </div>
  );
}
