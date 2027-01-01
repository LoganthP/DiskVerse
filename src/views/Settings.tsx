import { Eye, FolderPlus, Plus, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Logo } from '../components/Logo';
import { Button, Modal, Page, Presence, Segmented, Skeleton, Stat, Switch } from '../components/ui';
import { timings } from '../lib/perf';
import { ago, bytes, count, duration, plural, unitStep } from '../lib/format';
import { useLoad, useSticky } from '../lib/hooks';
import { attempt, refreshSnapshots, saveSettings, toast, useStore } from '../lib/store';
import { call, isDesktop, pickFolders } from '../lib/transport';
import type { Settings as S } from '../lib/types';

const TABS = ['General', 'Scanning', 'Duplicates', 'Cleanup', 'Monitoring', 'Privacy', 'Performance', 'About'] as const;
const Group = ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title} className="glass px-4 pt-3 pb-1"><h2 className="font-semibold">{title}</h2>{children}</section>;
type Tab = (typeof TABS)[number];

function Row({ title, note, children, wide }: { title: string; note?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`border-b border-line py-2.5 last:border-0 ${wide ? 'grid grid-cols-[minmax(0,1fr)] gap-2' : 'flex items-center gap-5'}`}>
      <div className="min-w-0 flex-1"><div className="font-medium">{title}</div>{note && <div className="max-w-[62ch] text-soft">{note}</div>}</div>
      <div className={wide ? '' : 'shrink-0'}>{children}</div>
    </div>
  );
}

function Num({ value, onSave, min = 0, max = 1e9, unit, label }: { value: number; onSave: (n: number) => void; min?: number; max?: number; unit?: string; label: string }) {
  const [v, set] = useState(String(value));
  useEffect(() => set(String(value)), [value]);
  const commit = () => {
    const n = Math.min(max, Math.max(min, Math.round(Number(v))));
    if (Number.isFinite(n) && n !== value) onSave(n);
    set(String(Number.isFinite(n) ? n : value));
  };
  return <label className="flex items-center gap-2 text-soft"><input className="field num w-[84px] text-right" type="number" min={min} max={max} value={v} aria-label={label} onChange={(e) => set(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />{unit}</label>;
}

function Chips({ items, onChange, placeholder, folders, label }: { items: string[]; onChange: (l: string[]) => Promise<unknown>; placeholder: string; folders?: boolean; label: string }) {
  const [v, set] = useState('');
  const add = async (l: string[]) => { if (l.length && (await onChange([...new Set([...items, ...l])]))) set(''); };
  return (
    <div className="grid gap-2">
      {!!items.length && <ul className="flex flex-wrap gap-1.5">{items.map((i) => <li key={i} className="flex max-w-full items-center gap-1.5 rounded-[7px] bg-raised py-1 pr-1.5 pl-2.5"><span className="truncate" title={i}>{i}</span><button type="button" aria-label={`Remove ${i}`} className="text-dim hover:text-text" onClick={() => onChange(items.filter((x) => x !== i))}><X size={13} /></button></li>)}</ul>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (v.trim()) add([v.trim()]); }}>
        <input className="field min-w-0 flex-1" value={v} onChange={(e) => set(e.target.value)} placeholder={placeholder} aria-label={label} />
        <Button type="submit" icon={<Plus size={14} />} disabled={!v.trim()}>Add</Button>
        {folders && isDesktop && <Button icon={<FolderPlus size={14} />} onClick={async () => add((await attempt(pickFolders)) ?? [])}>Choose</Button>}
      </form>
    </div>
  );
}

export function Settings() {
  const { settings: s, boot, revision } = useStore();
  const [tab, setTab] = useSticky<Tab>('settings.tab', 'General');
  const [erase, setErase] = useState(false);
  const mb = unitStep() ** 2;
  const set = (c: Partial<S>) => saveSettings(c);
  const toggle = (k: 'reduceMotion' | 'crossVolumes' | 'dupSkipProtected' | 'confirmTyped' | 'notifyScan' | 'notifyDuplicates', label: string) => <Switch on={s[k]} onChange={(v) => set({ [k]: v })} label={label} />;
  const body: Record<Tab, () => ReactNode> = {
    General: () => <>
      <Group title="Appearance">
      <Row title="Theme"><Segmented label="Theme" value={s.theme} onChange={(theme) => set({ theme })} options={[{ id: 'system', label: 'Match system' }, { id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} /></Row>
      <Row title="Size shown" note="On disk is the space a file occupies. File size is the length of its contents. Compression, cloud files and block sizes make them differ."><Segmented label="Size shown by default" value={s.metric} onChange={(metric) => set({ metric })} options={[{ id: 'allocated', label: 'On disk' }, { id: 'logical', label: 'File size' }]} /></Row>
      <Row title="Units" note="Windows counts 1 KB as 1,024 bytes, macOS and drive makers as 1,000."><Segmented label="Units" value={s.units} onChange={(units) => set({ units })} options={[{ id: 'binary', label: '1,024' }, { id: 'decimal', label: '1,000' }]} /></Row>
      <Row title="Reduce motion" note="The system setting is always respected. This turns motion off regardless.">{toggle('reduceMotion', 'Reduce motion')}</Row>
      <Row title="Save power in 3D" note="Draws at most 30 pictures a second. Automatic does this by itself on slow graphics."><Switch label="Save power in 3D" on={s.saver3d} onChange={(saver3d) => set({ saver3d })} /></Row>
      <Row title="3D maps" note="Automatic switches to the flat maps when the graphics hardware is too slow."><Segmented label="3D maps" value={s.view3d} onChange={(view3d) => { useStore.setState({ flat: false }); set({ view3d }); }} options={[{ id: 'auto', label: 'Automatic' }, { id: 'on', label: 'On' }, { id: 'off', label: 'Off' }]} /></Row>
      </Group>
      <Group title="Notifications">
      <Row title="When a scan finishes" note="Shown only while another window is in front.">{toggle('notifyScan', 'Notify when a scan finishes')}</Row>
      <Row title="When a duplicate search finishes">{toggle('notifyDuplicates', 'Notify when a duplicate search finishes')}</Row>
      </Group>
    </>,
    Scanning: () => <>
      <Group title="What is scanned">
      <Row title="Include other drives mounted inside a folder" note="Off by default, so a drive is not counted as part of another one. Symbolic links and junctions are never followed.">{toggle('crossVolumes', 'Include mounted drives')}</Row>
      <Row title="Without administrator rights" note="DiskVerse runs as you. Folders only an administrator can open are listed as unreadable in the scan details, never shown as empty."><span className="text-soft">Always</span></Row>
      </Group>
      <Group title="Exclusions">
      <Row wide title="Folders and files to skip" note="Skipped places are marked in the scan. Time Machine treats them as not comparable, not as deleted."><Chips folders label="Path to skip" items={s.excludedPaths} placeholder="Full path" onChange={(excludedPaths) => set({ excludedPaths })} /></Row>
      <Row wide title="Names to skip" note="Patterns such as *.tmp or node_modules."><Chips label="Name pattern to skip" items={s.excludedNames} placeholder="*.tmp" onChange={(excludedNames) => set({ excludedNames })} /></Row>
      </Group>
      <Group title="Speed">
      <Row title="Folders read at the same time" note="0 chooses automatically, up to 8. Use 1 or 2 for hard disks with spinning platters."><Num label="Scan threads" value={s.scanThreads} max={32} onSave={(scanThreads) => set({ scanThreads })} /></Row>
      <Row title="Files compared at the same time" note="Used by Duplicate Finder. Higher is faster on solid-state drives and slower on hard disks."><Num label="Comparison threads" value={s.hashThreads} min={1} max={16} onSave={(hashThreads) => set({ hashThreads })} /></Row>
      </Group>
    </>,
    Duplicates: () => <>
      <Group title="Duplicate search">
      <Row title="Smallest file to compare" note="In megabytes. The search page can override this once."><Num label="Smallest file to compare" value={Math.round(s.dupMinSize / mb)} unit="MB" onSave={(n) => set({ dupMinSize: Math.max(1, n * mb) })} /></Row>
      <Row title="Copy to suggest keeping"><Segmented label="Copy to keep" value={s.dupKeep} onChange={(dupKeep) => set({ dupKeep })} options={[{ id: 'oldest', label: 'Oldest' }, { id: 'newest', label: 'Newest' }, { id: 'shortestPath', label: 'Shortest path' }]} /></Row>
      <Row title="Skip protected locations" note="Leaves out system folders and folders you protected.">{toggle('dupSkipProtected', 'Skip protected locations')}</Row>
      <Row wide title="File types to leave out"><Chips label="Extension to leave out of duplicate search" items={s.dupExcludedExtensions} placeholder="dll" onChange={(dupExcludedExtensions) => set({ dupExcludedExtensions })} /></Row>
      </Group>
    </>,
    Cleanup: () => <>
      <Group title="What becomes a candidate">
      <Row title="Smallest candidate"><Num label="Smallest candidate" value={Math.round(s.cleanupMinSize / mb)} unit="MB" onSave={(n) => set({ cleanupMinSize: n * mb })} /></Row>
      <Row title="Youngest candidate" note="Files modified more recently are left out."><Num label="Youngest candidate" value={s.cleanupMinAgeDays} max={36500} unit="days" onSave={(cleanupMinAgeDays) => set({ cleanupMinAgeDays })} /></Row>
      <Row title="A file counts as large from"><Num label="Large file size" value={Math.round(s.largeFileSize / mb)} min={1} unit="MB" onSave={(n) => set({ largeFileSize: n * mb })} /></Row>
      <Row title="A file counts as old after"><Num label="Old file age" value={s.oldFileDays} min={1} max={36500} unit="days" onSave={(oldFileDays) => set({ oldFileDays })} /></Row>
      <Row title="Type a word to confirm" note="Asks you to type “move” in addition to the final review.">{toggle('confirmTyped', 'Type a word to confirm')}</Row>
      </Group>
      <Group title="Folders and types">
      <Row wide title="Protected folders" note="Nothing inside can be selected or moved. System and program folders are always protected."><Chips folders label="Folder to protect" items={s.protectedPaths} placeholder="Full path" onChange={(protectedPaths) => set({ protectedPaths })} /></Row>
      <Row wide title="Your temporary folders" note="Files in these folders become candidates. DiskVerse never assumes a folder is temporary because of its name."><Chips folders label="Temporary folder" items={s.tempPaths} placeholder="Full path" onChange={(tempPaths) => set({ tempPaths })} /></Row>
      <Row wide title="File types to leave out"><Chips label="Extension to leave out of cleanup" items={s.cleanupExcludedExtensions} placeholder="raw" onChange={(cleanupExcludedExtensions) => set({ cleanupExcludedExtensions })} /></Row>
      </Group>
    </>,
    Monitoring: () => <Monitoring hours={s.reconcileHours} />,
    Privacy: () => <Privacy key={revision} onErase={() => setErase(true)} />,
    Performance: () => <Speed />,
    About: () => (
      <><section className="glass flex items-start gap-5 p-4">
        <Logo size={76} animate />
        <div className="grid gap-1.5"><h2 className="text-[19px] font-semibold tracking-tight">DiskVerse {boot!.version}</h2><p>Understand every gigabyte.</p>
          <p className="max-w-[58ch] text-soft">Built with Tauri, Rust, React and SQLite. Released under the MIT license. Sizes come from the filesystem; anything estimated is labelled.</p>
          <p className="mt-2 text-dim"><button type="button" className="underline underline-offset-2" onClick={() => useStore.setState({ dialog: 'shortcuts' })}>Keyboard shortcuts</button></p></div>
      </section><Group title="Updates"><Updates version={boot!.version} /></Group></>
    ),
  };
  return (
    <Page title="Settings">
      <div className="flex min-h-0 flex-1 gap-3">
        <nav aria-label="Settings sections" className="flex w-[132px] shrink-0 flex-col gap-0.5">
          {TABS.map((t) => <button key={t} type="button" aria-current={tab === t ? 'true' : undefined} onClick={() => setTab(t)} className="row h-[32px] px-3 text-left text-soft aria-[current]:bg-raised aria-[current]:font-medium aria-[current]:text-text">{t}</button>)}
        </nav>
        <section className="scroll min-w-0 flex-1" aria-label={tab}><div className="max-w-[1240px] columns-[430px] gap-2.5 [&>*]:mb-2.5 [&>*]:break-inside-avoid">{body[tab]()}</div></section>
      </div>
      <Presence>{erase && (
        <Modal title="Erase all history?" width={460} onClose={() => setErase(false)} footer={<><Button data-autofocus onClick={() => setErase(false)}>Keep history</Button><Button kind="danger" onClick={async () => { const ok = await attempt(async () => { await call('eraseHistory'); return true; }); setErase(false); if (ok) { await refreshSnapshots(); toast('ok', 'History erased'); } }}>Erase history</Button></>}>
          <p className="text-soft">Every scan, duplicate result and cleanup record is removed from this computer and cannot be restored. Your files and settings stay as they are.</p>
        </Modal>
      )}</Presence>
    </Page>
  );
}

function Monitoring({ hours }: { hours: number }) {
  const [n, bump] = useState(0);
  const { data } = useLoad(() => call('monitors'), [n]);
  useEffect(() => { const t = setInterval(() => bump((x) => x + 1), 4000); return () => clearInterval(t); }, []);
  const add = async (l: string[]) => { for (const path of l) await attempt(() => call('monitorAdd', { path })); bump((x) => x + 1); return true; };
  return <><Group title="Folder monitoring">
    <Row wide title="Watched folders" note="Off unless you add a folder. The system reports changes while DiskVerse is open; sizes still come only from scans.">
      <Chips folders label="Folder to watch" items={[]} placeholder="Full path" onChange={add} />
      <ul className="mt-2 grid gap-1.5">{data?.map((m) => (
        <li key={m.path} className="flex items-center gap-3 rounded-[9px] border border-line px-3 py-2"><Eye size={15} className="text-soft" />
          <div className="min-w-0 flex-1"><div className="truncate font-medium">{m.path}</div><div className="text-soft">{m.problem ? `Not watching: ${m.problem}` : m.changes ? `${plural(m.changes, 'change')} since the last scan, latest ${ago(m.lastChange!)}` : 'No changes since the last scan'}</div></div>
          <Button onClick={async () => { await attempt(() => call('monitorRemove', { path: m.path })); bump((x) => x + 1); }}>Stop</Button></li>
      ))}</ul>
    </Row>
    <Row title="Scan again after changes" note="At most this often. The scan also corrects changes the system failed to report."><Num label="Hours between automatic scans" value={hours} min={1} max={720} unit="hours" onSave={(reconcileHours) => saveSettings({ reconcileHours })} /></Row>
  </Group></>;
}

function Privacy({ onErase }: { onErase: () => void }) {
  const { data } = useLoad(() => call('storage'), []);
  return <><Group title="Your data">
    <Row title="Everything stays on this computer" note="No account, no telemetry, no uploads. DiskVerse contacts the internet only if you check for updates."><span className="text-soft">Always</span></Row>
    <Row title="What is stored" note={<>Names, sizes and dates of scanned files, never their contents. Only your user account can read the folder: <span className="selectable break-all">{data?.location}</span></>}><span className="num text-soft">{data ? bytes(data.database) : ''}</span></Row>
    <Row title="Stored history" note={data && (data.healthy ? 'The integrity check passed.' : 'The integrity check found damage. Erase the history and scan again.')}><Button kind="danger" onClick={onErase}>Erase history</Button></Row>
  </Group></>;
}

const COMMAND: Record<string, string> = { Children: 'Folder contents', Tree: 'Map data', Inspect: 'Inspector', Files: 'File search', Planner: 'Cleanup plan', Insights: 'Insights', Analytics: 'Intelligence charts', Diff: 'Compare two scans', DiffLevel: 'Compare one folder', Duplicates: 'Duplicate results', CompareFolders: 'Compare two folders', Bootstrap: 'Start', Snapshots: 'List of scans', CleanupPrepare: 'Check files before cleanup', CleanupExecute: 'Move files to the trash', Report: 'Write a report', CompareLevel: 'Compare one folder level', Ages: 'Age chart', AgeFiles: 'Files by age', Preview: 'Preview', Locate: 'Find a path', Exists: 'Check places in another scan', DuplicatesStart: 'Start duplicate search', ScanStart: 'Start a scan', SetSettings: 'Save settings', QueueAdd: 'Add to review' };
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : n >= 10 ? `${Math.round(n)} ms` : `${n.toFixed(1)} ms`);
/** Measured while the app runs. Nothing here leaves the computer. */
function Speed() {
  const [n, bump] = useState(0);
  const { data } = useLoad(() => call('performance'), [n]);
  useEffect(() => { const t = setInterval(() => bump((x) => x + 1), 2000); return () => clearInterval(t); }, []);
  if (!data) return <Skeleton className="h-[240px]" />;
  const table = (rows: { name: string; count: number; medianMs: number; p95Ms: number; maxMs: number }[]) => (
    <table className="num my-1.5 w-full table-fixed"><thead className="text-dim"><tr><th className="w-[46%] text-left font-normal">Measured</th>{['Times', 'Typical', 'Slow (95%)', 'Slowest'].map((h) => <th key={h} className="text-right font-normal">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.name} className="border-t border-line"><td className="truncate py-[5px]" title={r.name}>{COMMAND[r.name] ?? r.name}</td><td className="text-right text-soft">{count(r.count)}</td><td className="text-right">{ms(r.medianMs)}</td><td className="text-right text-soft">{ms(r.p95Ms)}</td><td className="text-right text-soft">{ms(r.maxMs)}</td></tr>)}</tbody></table>
  );
  const ui = timings().filter((t) => !t.name.startsWith('Waiting for'));
  const engine = [...data.calls].sort((a, b) => b.medianMs - a.medianMs);
  return <>
    <Group title="Now">
      <div className="grid grid-cols-2 gap-4 py-2.5"><Stat label="Memory, engine" value={data.memory ? bytes(data.memory) : 'Unknown'} sub="The window itself uses more" /><Stat label="Processor" value={data.cpu === null ? '…' : `${data.cpu.toFixed(1)}%`} sub="Of one core, last 2 seconds" />
        {data.scan && <><Stat label="Last scan" value={duration(data.scan.durationMs)} sub={`${count(data.scan.files)} files`} /><Stat label="Scan speed" value={`${count(Math.round(data.scan.filesPerSecond))} files/s`} sub={`${count(Math.round(data.scan.dirsPerSecond))} folders/s`} /></>}
        {data.cleanup && <Stat label="Last cleanup" value={ms(data.cleanup.durationMs)} sub={plural(data.cleanup.files, 'file')} />}</div>
      {data.debugBuild && <p className="pb-2.5 text-warn">This is a development build. The installed version is faster.</p>}
    </Group>
    <Group title="Interface">{ui.length ? table(ui) : <p className="py-2 text-soft">Appears as you use the app.</p>}</Group>
    <Group title="Engine answers">{engine.length ? table(engine) : <p className="py-2 text-soft">Appears as you use the app.</p>}</Group>
  </>;
}

interface UpdateInfo { configured: boolean; available?: { version: string; notes: string | null } }
function Updates({ version }: { version: string }) {
  const [state, set] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: configured } = useLoad(async () => (isDesktop ? (await import('@tauri-apps/api/core')).invoke<boolean>('updates_configured') : false), []);
  const run = async (cmd: 'check_update' | 'install_update') => {
    setBusy(true);
    const r = await attempt(async () => (await import('@tauri-apps/api/core')).invoke<UpdateInfo>(cmd).catch((e) => { throw new Error(String(e)); }));
    if (r) set(r);
    setBusy(false);
  };
  return <>
    <Row title={`Version ${version}`} note={configured ? 'Updates are downloaded only when you ask, and installed only if their signature matches the key built into this app.' : 'This build has no update address. Install newer versions from the project’s release page.'}>
      {configured && <Button busy={busy} onClick={() => run('check_update')}>Check for updates</Button>}
    </Row>
    {state && (state.available ? <Row title={`Version ${state.available.version} is available`} note={state.available.notes}><Button kind="solid" busy={busy} onClick={() => run('install_update')}>Install and restart</Button></Row> : <p className="py-3 text-soft">You have the latest version.</p>)}
  </>;
}
