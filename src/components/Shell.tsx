import {
  Clock, Columns2, Copy as Restore, Files, FolderClock, Gauge, Lightbulb, LoaderCircle, Minus, Orbit, Pause, Play, ScanSearch, Search, Settings, Sparkles, Square, X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { ago, bytes, count, dateTime, duration, plural, rootName, scanName } from '../lib/format';
import { attempt, connected, dismiss, finished, go, selectSnapshot, useSnapshot, useStore, type View } from '../lib/store';
import { call, isDesktop } from '../lib/transport';
import { prefetch, useQuery } from '../lib/hooks';
import { Logo } from './Logo';
import { Button, Kbd } from './ui';

export const VIEWS: { id: View; label: string; short: string; icon: ReactNode }[] = [
  { id: 'command', label: 'Command Center', short: 'Center', icon: <Gauge size={19} /> },
  { id: 'universe', label: 'Storage Universe', short: 'Universe', icon: <Orbit size={19} /> },
  { id: 'large', label: 'Large Files', short: 'Large', icon: <Files size={19} /> },
  { id: 'duplicates', label: 'Duplicate Finder', short: 'Duplicate', icon: <Restore size={19} /> },
  { id: 'intelligence', label: 'Intelligence', short: 'Intelligence', icon: <Lightbulb size={19} /> },
  { id: 'timemachine', label: 'Storage Time Machine', short: 'Time', icon: <FolderClock size={19} /> },
  { id: 'planner', label: 'Smart Cleanup Planner', short: 'Cleanup', icon: <Sparkles size={19} /> },
  { id: 'history', label: 'History', short: 'History', icon: <Clock size={19} /> },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: <Settings size={19} /> },
  { id: 'compare', label: 'Compare folders', short: 'Compare', icon: <Columns2 size={19} /> },
];
/** Settings stays at the bottom; the number of its shortcut has not changed. */
const RAIL = [...VIEWS.filter((v) => v.id !== 'settings'), VIEWS.find((v) => v.id === 'settings')!];
/** Pages that need a moment start loading when the pointer reaches their button. */
const EARLY: Partial<Record<View, (s: { snapshot: number }) => void>> = {
  intelligence: (s) => { prefetch('insights', s); prefetch('analytics', s); }, planner: (s) => { prefetch('planner', s); prefetch('queue', s); },
  timemachine: (s) => {
    const { snapshots } = useStore.getState();
    const at = snapshots.find((x) => x.id === s.snapshot);
    const list = snapshots.filter((x) => finished(x) && x.lineage === at?.lineage).sort((a, b) => a.id - b.id);
    if (list.length > 1) prefetch('diff', { before: list.at(-2)!.id, after: list.at(-1)!.id });
  },
};

const win = async () => (await import('@tauri-apps/api/window')).getCurrentWindow();

/** The window has no native frame on Windows and Linux; macOS keeps its own buttons. */
export function WindowControls({ className = '' }: { className?: string }) {
  const mac = useStore((s) => s.boot?.platform === 'macos');
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!isDesktop) return;
    let off = () => {};
    win().then(async (w) => {
      setMax(await w.isMaximized());
      off = await w.onResized(async () => setMax(await w.isMaximized()));
    });
    return () => off();
  }, []);
  if (!isDesktop || mac) return <span className="w-2" />;
  return (
    <div className={`flex h-full ${className}`}>
      {([['Minimize', <Minus size={15} />, 'minimize'], [max ? 'Restore' : 'Maximize', max ? <Restore size={12} /> : <Square size={12} />, 'toggleMaximize'], ['Close', <X size={16} />, 'close']] as const).map(([l, i, a]) => (
        <button key={a} type="button" aria-label={l} onClick={() => win().then((w) => w[a]())} className={`grid h-full w-[44px] place-items-center text-soft ${a === 'close' ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-hover'}`}>{i}</button>
      ))}
    </div>
  );
}

export function TitleBar() {
  const mac = useStore((s) => s.boot?.platform === 'macos');
  const snapshots = useStore((s) => s.snapshots);
  const snap = useSnapshot();
  const volumes = useStore((s) => s.volumes);
  const list = snapshots.filter(finished);
  return (
    <div data-tauri-drag-region className={`relative z-20 flex h-[42px] shrink-0 items-center gap-3 pl-4 ${mac ? 'pl-[84px]' : ''}`}>
      <div className="pointer-events-none flex items-center gap-2">
        <Logo size={21} /><span className="text-[14px] font-semibold tracking-[-0.01em]">DiskVerse</span>
      </div>
      {!!list.length && (
        <select
          aria-label="Scan shown" className="field ml-3 h-[27px] max-w-[330px]" value={snap?.id ?? ''} title={snap ? `Scanned ${dateTime(snap.finished ?? snap.started)}` : ''}
          onChange={(e) => selectSnapshot(Number(e.target.value))}
        >
          {[...new Set(list.map((s) => s.lineage))].map((l) => {
            const scans = list.filter((s) => s.lineage === l);
            return <optgroup key={l} label={`${scanName(scans[0])}${connected(scans[0], volumes) === false ? ', not connected' : ''}`}>{scans.map((s) => <option key={s.id} value={s.id}>{scanName(s)}, {ago(s.finished ?? s.started)} ({bytes(s.allocated)})</option>)}</optgroup>;
          })}
        </select>
      )}
      <button
        type="button" onClick={() => useStore.setState({ dialog: 'palette' })}
        className="field mx-auto flex h-[27px] w-[min(340px,30vw)] items-center gap-2 text-dim"
      >
        <Search size={13} /><span className="flex-1 truncate text-left">Search files, folders and actions</span><Kbd>{mac ? '⌘K' : 'Ctrl K'}</Kbd>
      </button>
      <Button kind="solid" icon={<ScanSearch size={14} />} className="h-[27px]" onClick={() => useStore.setState({ dialog: 'scan' })}>Scan</Button>
      <WindowControls />
    </div>
  );
}

export function Rail() {
  const view = useStore((s) => s.view);
  const current = useStore((s) => s.current);
  const waiting = useQuery('queue', current ? { snapshot: current } : null, true).data?.length ?? 0;
  return (
    <nav aria-label="Main" className="flex w-[76px] shrink-0 flex-col items-center gap-[3px] pt-1 pb-3 pl-2">
      {RAIL.map((v) => (
        <button
          key={v.id} type="button" aria-current={view === v.id ? 'page' : undefined} title={`${v.label} (Ctrl+${(VIEWS.indexOf(v) + 1) % 10})`} aria-label={v.id === 'planner' && waiting ? `${v.label}, ${count(waiting)} in review` : v.label} onClick={() => go(v.id)} onPointerEnter={() => current && EARLY[v.id]?.({ snapshot: current })}
          className={`relative flex h-[min(52px,calc((100vh-70px)/10-3px))] w-[64px] flex-col items-center justify-center gap-[3px] rounded-[11px] text-dim hover:text-text aria-[current]:text-text ${v.id === 'settings' ? 'mt-auto' : ''}`}
        >
          {view === v.id && <motion.span layoutId="rail" className="glass absolute inset-0" style={{ borderRadius: 11 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }} />}
          <span className="relative">{v.icon}{v.id === 'planner' && waiting > 0 && <span aria-hidden className="num absolute -top-1.5 left-3 min-w-[16px] rounded-full bg-solid px-1 text-center text-[10px] leading-[16px] font-semibold text-onsolid before:content-[attr(data-n)]" data-testid="review-count" data-n={waiting > 99 ? '99+' : waiting} />}</span><span className="relative text-[11px] font-medium">{v.short}</span>
        </button>
      ))}
    </nav>
  );
}

const STAGE = { grouping: 'Grouping files by size', sampling: 'Comparing the start and end of files', hashing: 'Hashing full contents', verifying: 'Verifying byte by byte' };

/** Live work. A percentage appears only where the total is known or clearly labelled an estimate. */
export function ActivityBar() {
  const { scan, dup, cleaning } = useStore();
  let body: ReactNode = null;
  if (scan?.active) {
    const p = scan.progress;
    const [done, of, basis] = scan.volumeUsed ? [p.allocated, scan.volumeUsed, 'of the used space the system reports']
      : scan.expectedItems ? [p.files + p.dirs, scan.expectedItems, 'of the items in the previous scan'] : [0, 0, ''];
    const share = of ? Math.min(0.99, done / of) : null;
    body = (
      <Job
        title={scan.paused ? 'Scan paused' : `Scanning ${rootName(scan.root)}`} share={share} active={!scan.paused}
        main={`${plural(p.files, 'file')} in ${plural(p.dirs, 'folder')}, ${bytes(p.allocated)}`}
        side={<>{share !== null ? `About ${Math.round(share * 100)}% ${basis}` : `${count(p.queued)} folders waiting`}{p.issues > 0 && `, ${count(p.issues)} noted`}, {duration(p.elapsedMs)}</>}
        detail={p.current} paused={scan.paused} more={scan.queue.length ? `Next: ${scan.queue.map(rootName).join(', ')}` : ''}
        onPause={() => attempt(async () => useStore.setState({ scan: await call('scanPause', { paused: !scan.paused }) }))}
        onCancel={() => attempt(() => call('scanCancel'))}
      />
    );
  } else if (dup?.active) {
    const p = dup.progress;
    const share = p?.total ? p.done / p.total : null;
    const size = p && (p.stage === 'hashing' || p.stage === 'verifying');
    body = (
      <Job
        title={dup.paused ? 'Duplicate search paused' : 'Finding duplicates'} share={share} active={!dup.paused} main={p ? STAGE[p.stage] : 'Starting'}
        side={p?.total ? `${size ? bytes(p.done) : count(p.done)} of ${size ? bytes(p.total) : count(p.total)}` : ''} detail={p?.candidates ? plural(p.candidates, 'candidate') : ''} paused={dup.paused}
        onPause={() => attempt(async () => useStore.setState({ dup: await call('duplicatesPause', { paused: !dup.paused }) }))}
        onCancel={() => attempt(() => call('duplicatesCancel'))}
      />
    );
  } else if (cleaning) {
    body = <Job title="Moving files" share={cleaning.done / cleaning.total} active main={`${cleaning.done} of ${cleaning.total}`} side="" detail="" />;
  }
  return (
    <AnimatePresence>
      {body && (
        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="shrink-0 overflow-hidden">
          <div className="px-4 pb-1">{body}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Job(p: {
  title: string; share: number | null; main: string; side: ReactNode; detail: string; more?: string; active: boolean; paused?: boolean;
  onPause?: () => void; onCancel?: () => void;
}) {
  return (
    <div className="glass overflow-hidden" data-testid="activity" role="status">
      <div className="flex items-center gap-3 px-3.5 py-2">
        <LoaderCircle size={17} className={`shrink-0 text-soft ${p.active ? 'spin' : ''}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <span className="font-semibold">{p.title}</span><span className="num text-soft">{p.main}</span><span className="num ml-auto shrink-0 text-dim">{p.side}</span>
          </div>
          <div className="truncate text-[12px] text-dim">{p.detail || '\u00a0'} {p.more}</div>
        </div>
        {p.onPause && <Button icon={p.paused ? <Play size={13} /> : <Pause size={13} />} onClick={p.onPause}>{p.paused ? 'Resume' : 'Pause'}</Button>}
        {p.onCancel && <Button onClick={p.onCancel}>Cancel</Button>}
      </div>
      <div className="h-[3px] bg-raised">
        {p.share !== null && <motion.div className="h-full bg-solid" initial={false} animate={{ width: `${p.share * 100}%` }} transition={{ duration: 0.2, ease: 'linear' }} />}
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[360px] flex-col gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id} layout initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2 }}
            role={t.kind === 'error' ? 'alert' : 'status'} className="sheet pointer-events-auto flex items-start gap-3 px-3.5 py-3" style={{ borderRadius: 12 }}
          >
            <span className={`mt-[5px] size-2 shrink-0 rounded-full ${t.kind === 'error' ? 'bg-bad' : t.kind === 'ok' ? 'bg-good' : 'bg-dim'}`} />
            <span className="min-w-0 flex-1 break-words">{t.text}</span>
            {t.action && <button type="button" className="shrink-0 font-semibold underline underline-offset-2" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
            <button type="button" aria-label="Dismiss" className="text-dim hover:text-text" onClick={() => dismiss(t.id)}><X size={14} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
