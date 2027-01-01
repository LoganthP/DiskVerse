import { create } from 'zustand';
import { bytes, count, key, parent, plural, setUnits } from './format';
import { untilPaint } from './perf';
import { call, EngineError, isDesktop, listen, notify } from './transport';
import type {
  Bootstrap, Category, DupState, EngineEvent, Metric, Path, ScanState, Settings, Snapshot, Volume,
} from './types';

export type View =
  | 'command' | 'universe' | 'large' | 'duplicates' | 'intelligence' | 'timemachine' | 'planner' | 'history' | 'settings' | 'compare';
export type Tint = 'kind' | 'heat' | 'age';
export type Mode = 'treemap' | 'sunburst' | 'galaxy';
export interface Toast { id: number; kind: 'ok' | 'error' | 'info'; text: string; action?: { label: string; run: () => void } }

interface State {
  ready: boolean;
  fatal: string | null;
  boot: Bootstrap | null;
  settings: Settings;
  snapshots: Snapshot[];
  volumes: Volume[];
  /** Snapshot every view is looking at. */
  current: number | null;
  view: View;
  scan: ScanState | null;
  dup: DupState | null;
  cleaning: { done: number; total: number } | null;
  /** Bumped when stored results changed, so views reload. */
  revision: number;

  // Folder exploration, shared by every visualisation, the list and the inspector.
  path: Path;
  back: Path[];
  forward: Path[];
  /** How the open folder was reached: returning brings back the camera it had. */
  moved: 'in' | 'back';
  selected: Path | null;
  marked: Path[];
  recent: Path[];
  mode: Mode;
  /** Only files of these kinds are counted on the map and in the list; empty means all. */
  cats: Category[];
  tint: Tint;
  /** The flat view was chosen for this session, by the user or because 3D ran too slowly. */
  flat: boolean;
  /** Panels hidden, the map as large as possible. */
  focus: boolean;
  /** The map fills the whole screen. */
  full: boolean;
  /** Side panels of Storage Universe, kept between starts. */
  panels: { left: boolean; right: boolean };
  /** What dragging does on the 3D maps. */
  tool: 'orbit' | 'pan';
  /** Where the user was on each drive, so switching back returns there. */
  trips: Record<string, Trip>;
  preview: Path | null;
  compare: [Path, Path] | null;
  /** The two sides of the comparison page. */
  versus: { a: Side2 | null; b: Side2 | null };

  // Hand-over between views
  dupGroup: number | null;
  diffPair: [number, number] | null;
  plannerFocus: Path | null;
  largeFilter: { cat?: Category; ext?: string; preset?: string } | null;

  toasts: Toast[];
  dialog: null | 'scan' | 'palette' | 'shortcuts' | 'report';
  cleanup: Path[] | null;
}

export interface Side2 { snapshot: number; path: Path }
interface Trip { path: Path; back: Path[]; forward: Path[]; recent: Path[] }
const PANELS = 'dv.panels';
const panels = () => {
  try { return { left: true, right: true, ...JSON.parse(localStorage.getItem(PANELS) ?? '{}') }; } catch { return { left: true, right: true }; }
};
export function togglePanel(side: 'left' | 'right') {
  set((s) => {
    const next = { ...s.panels, [side]: s.focus || !s.panels[side] };
    try { localStorage.setItem(PANELS, JSON.stringify(next)); } catch { /* only a convenience */ }
    return { panels: next, focus: false };
  });
}

const empty = {} as Settings;
export const useStore = create<State>(() => ({
  ready: false, fatal: null, boot: null, settings: empty, snapshots: [], volumes: [], current: null, view: 'command',
  scan: null, dup: null, cleaning: null, revision: 0,
  path: [], back: [], forward: [], moved: 'in', selected: null, marked: [], recent: [], mode: 'treemap', cats: [], tint: 'kind', flat: false, focus: false, full: false, panels: panels(), tool: 'orbit', trips: {}, preview: null, compare: null, versus: { a: null, b: null },
  dupGroup: null, diffPair: null, plannerFocus: null, largeFilter: null, toasts: [], dialog: null, cleanup: null,
}));
const { getState: get, setState: set } = useStore;

export const finished = (s: Snapshot) => s.status === 'complete' || s.status === 'partial';
/** A scan with the totals it measured, for lists that compare scans with each other. */
export const asScanned = (s: Snapshot): Snapshot => ({ ...s, ...s.scanned });
export const useSnapshot = () => useStore((s) => s.snapshots.find((x) => x.id === s.current) ?? null);
export const useMetric = (): Metric => useStore((s) => s.settings.metric);

let toastId = 0;
export function toast(kind: Toast['kind'], text: string, action?: Toast['action']) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text, action }] }));
  setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 5500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Runs an action and shows any failure instead of swallowing it. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof EngineError && e.code === 'cancelled')) toast('error', (e as Error).message);
    return undefined;
  }
}

let started = false;
/** Runs once: development mode mounts the interface twice, which used to double every message. */
export async function start() {
  if (started) return;
  started = true;
  try {
    const boot = await call('bootstrap');
    setUnits(boot.settings.units);
    const last = boot.snapshots.find(finished);
    set({
      boot, settings: boot.settings, snapshots: boot.snapshots, current: last?.id ?? null, ready: true,
      scan: boot.scan.active ? boot.scan : null, dup: boot.duplicates.active ? boot.duplicates : null,
    });
    await listen(onEvent);
    refreshVolumes();
  } catch (e) {
    started = false;
    set({ fatal: (e as Error).message });
  }
}

export async function refreshVolumes() {
  try {
    set({ volumes: await call('volumes') });
  } catch {
    /* the previous list stays visible */
  }
}

export async function refreshSnapshots(select?: number, recheck = false) {
  const snapshots = await call('snapshots');
  const wanted = select ?? get().current;
  const current = snapshots.some((x) => x.id === wanted && finished(x)) ? wanted : (snapshots.find(finished)?.id ?? null);
  await moveTo(current, snapshots, recheck);
}
const home = { path: [], back: [], forward: [], selected: null, marked: [], recent: [], cats: [] };
const lineageOf = (l: Snapshot[], id: number | null) => l.find((x) => x.id === id)?.lineage ?? '';

let turn = 0;
/**
 * The only way the shown scan changes. Another scan of the same place keeps the folder and the
 * selection if they still exist. Another drive never inherits a selection: it opens where the
 * user last was on it. `recheck` also tests the open folder and the selection when the scan stays
 * the same, because files were moved.
 */
async function moveTo(id: number | null, snapshots: Snapshot[], recheck = false) {
  const mine = ++turn;
  const s = get();
  const revision = snapshots === s.snapshots ? s.revision : s.revision + 1;
  if ((id === s.current && !recheck) || id === null) return set(id === null ? { snapshots, current: null, revision, ...home } : { snapshots, revision });
  const [from, to] = [lineageOf(s.snapshots, s.current) || lineageOf(snapshots, s.current), lineageOf(snapshots, id)];
  const same = from === to;
  const trips = from ? { ...s.trips, [from]: { path: s.path, back: s.back, forward: s.forward, recent: s.recent } } : s.trips;
  const want: Trip & { selected: Path | null; marked: Path[] } = same ? s : { ...(trips[to] ?? { path: [], back: [], forward: [], recent: [] }), selected: null, marked: [] };
  const all = [want.path, ...want.back, ...want.forward, ...want.recent, ...want.marked, ...(want.selected ? [want.selected] : [])];
  const known = new Set<string>();
  if (all.some((p) => p.length)) {
    // Parents too: when the open folder is gone, the nearest one that exists opens instead.
    const ask = [...new Map(all.flatMap((p) => p.map((_, i) => p.slice(0, i + 1))).map((p) => [key(p), p])).values()];
    const has = await call('exists', { snapshot: id, paths: ask }).catch(() => ask.map(() => false));
    if (mine !== turn) return;
    ask.forEach((p, i) => has[i] && known.add(key(p)));
  }
  const ok = (p: Path) => !p.length || known.has(key(p));
  let path = want.path;
  while (!ok(path)) path = parent(path);
  const stayed = path === want.path;
  set({
    snapshots, revision, trips, current: id, path, back: want.back.filter(ok), forward: want.forward.filter(ok), recent: want.recent.filter(ok),
    selected: stayed && want.selected && ok(want.selected) ? want.selected : null, marked: stayed ? want.marked.filter(ok) : [],
    ...(recheck ? { preview: null, compare: null } : {}),
    ...(same ? {} : { cats: [], preview: null, dupGroup: null, diffPair: null, plannerFocus: null, largeFilter: null, compare: null, cleanup: null }),
  });
}

/** Whether the drive a scan came from is plugged in right now. `null` while that is unknown. */
export function connected(s: Snapshot | null, volumes: Volume[]): boolean | null {
  if (!s?.volume || !volumes.length) return null;
  return volumes.some((v) => v.id === s.volume!.id);
}
export const useOffline = () => connected(useSnapshot(), useStore((s) => s.volumes)) === false;

async function onEvent(e: EngineEvent) {
  switch (e.type) {
    case 'scan':
      set({ scan: e.data });
      break;
    case 'scanFinished': {
      const { snapshot, status, message, remaining, root } = e.data;
      if (remaining === 0) set({ scan: null });
      const at = get().snapshots.find((x) => x.id === get().current);
      const same = !at || at.root === root;
      // A finished scan of another drive does not take the user away from what they look at.
      await refreshSnapshots(same || get().view === 'command' ? (snapshot ?? undefined) : undefined);
      refreshVolumes();
      const s = get().snapshots.find((x) => x.id === snapshot);
      if (s) {
        const text = `${message}: ${plural(s.files, 'file')}, ${bytes(s.allocated)}`;
        toast(status === 'complete' ? 'ok' : 'info', text, {
          label: 'Explore', run: async () => { await selectSnapshot(s.id); go('universe'); },
        });
        if (get().settings.notifyScan) notify('Scan finished', `${root}: ${text}`);
      } else if (status === 'cancelled') toast('info', 'Scan cancelled. Nothing was saved.');
      else toast('error', message);
      break;
    }
    case 'duplicates':
      set({ dup: e.data });
      break;
    case 'duplicatesFinished':
      set({ dup: null });
      await refreshSnapshots();
      toast(e.data.status === 'done' ? 'ok' : e.data.status === 'cancelled' ? 'info' : 'error', e.data.message);
      if (get().settings.notifyDuplicates && e.data.status === 'done') notify('Duplicate search finished', e.data.message);
      break;
    case 'cleanup':
      set({ cleaning: e.data });
      break;
    case 'cleanupFinished':
      set({ cleaning: null });
      await refreshSnapshots(undefined, true);
      refreshVolumes();
      break;
    case 'volumes': {
      const before = get().volumes;
      set({ volumes: e.data });
      const at = get().snapshots.find((x) => x.id === get().current) ?? null;
      const [was, is] = [connected(at, before), connected(at, e.data)];
      if (was !== false && is === false) {
        // Nothing may still point at files that cannot be reached.
        set({ cleanup: null, preview: null });
        toast('info', `${at!.volume!.label} (${at!.volume!.mount}) was disconnected. You can keep exploring its last scan.`);
      } else if (was === false && is) toast('ok', `${at!.volume!.label} (${at!.volume!.mount}) is connected again.`);
      set((s) => ({ revision: s.revision + 1 }));
      break;
    }
    case 'changed':
      await refreshSnapshots();
  }
}

export function go(view: View) {
  if (get().full) setFull(false);
  if (view !== get().view) untilPaint('Opening a page');
  set({ view, dialog: null, focus: false, full: false });
}

export const selectSnapshot = (id: number) => moveTo(id, get().snapshots);

// ---- Exploration ----

export function navigate(path: Path) {
  set((s) => {
    if (key(path) === key(s.path)) return {};
    return {
      path, back: [...s.back.slice(-99), s.path], forward: [], moved: path.length < s.path.length && path.every((x, i) => x === s.path[i]) ? 'back' : 'in', selected: null, marked: [],
      recent: [path, ...s.recent.filter((r) => key(r) !== key(path))].filter((r) => r.length).slice(0, 8),
    };
  });
}
/** Full screen for the map: the window itself in the app, the page in a browser. */
export async function setFull(full: boolean) {
  set({ full });
  if (isDesktop) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setFullscreen(full).catch(() => {});
  } else if (full) await document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
}
export const up = () => get().path.length && navigate(parent(get().path));
export function goBack() {
  set((s) => {
    const to = s.back.at(-1);
    return to ? { path: to, moved: 'back', back: s.back.slice(0, -1), forward: [s.path, ...s.forward], selected: null, marked: [] } : {};
  });
}
export function goForward() {
  set((s) => {
    const [to, ...rest] = s.forward;
    return to ? { path: to, moved: 'back', forward: rest, back: [...s.back, s.path], selected: null, marked: [] } : {};
  });
}
/** A plain click: selects, or lets go of what was already selected. The open folder stays. */
export function pick(path: Path | null) {
  const s = get();
  const again = path && s.selected && s.marked.length < 2 && key(path) === key(s.selected);
  select(again ? null : path);
}
/** Selects one entry, or toggles it in the multi-selection. */
export function select(path: Path | null, multi = false) {
  set((s) => {
    if (!path || !multi) return { selected: path, marked: path ? [path] : [] };
    const has = s.marked.some((m) => key(m) === key(path));
    const marked = has ? s.marked.filter((m) => key(m) !== key(path)) : [...s.marked, path];
    return { marked, selected: marked.at(-1) ?? null };
  });
}
export const preview = (path: Path | null) => set({ preview: path });
/** Highlights a file or folder where it is: its parent opens and the entry is selected. */
export function locate(path: Path) {
  if (!path.length) return showInUniverse([], true);
  navigate(parent(path));
  set({ view: 'universe', dialog: null, cats: [], selected: path, marked: [path] });
}
/** Opens a folder, or the folder around a file with the file selected, in Storage Universe. */
export function showInUniverse(path: Path, isDir: boolean) {
  const folder = isDir ? path : parent(path);
  navigate(folder);
  set({ view: 'universe', dialog: null, cats: [], ...(isDir ? {} : { selected: path, marked: [path] }) });
}

/** Two folders open the comparison page; anything with a file in it is compared in a window. */
export async function compareMarked(pair: [Path, Path]) {
  const snapshot = get().current!;
  const both = await attempt(() => Promise.all(pair.map((path) => call('inspect', { snapshot, path }))));
  if (!both || get().current !== snapshot) return;
  if (both.every((x) => x.item.isDir)) {
    set({ versus: { a: { snapshot, path: pair[0] }, b: { snapshot, path: pair[1] } } });
    go('compare');
  } else set({ compare: pair });
}

// ---- Actions ----

export async function saveSettings(change: Partial<Settings>) {
  const settings = await attempt(() => call('setSettings', { settings: { ...get().settings, ...change } }));
  if (settings) {
    setUnits(settings.units);
    set((s) => ({ settings, revision: s.revision + 1 }));
  }
  return settings;
}

export async function startScan(paths: string[]) {
  const ok = await attempt(async () => {
    await call('scanStart', { paths });
    return true;
  });
  if (ok) set({ dialog: null, scan: get().scan ?? (await call('scanState').then((s) => (s.active ? s : null))) });
  return !!ok;
}

export async function addToCleanup(paths: Path[], source: string) {
  const snapshot = get().current;
  if (!snapshot || !paths.length) return;
  const r = await attempt(() => call('queueAdd', { snapshot, paths, source }));
  if (!r) return;
  set((s) => ({ revision: s.revision + 1 }));
  if (r.added) {
    const what = r.added === 1 ? `“${paths.length === 1 ? paths[0].at(-1) : '1 item'}”` : plural(r.added, 'item');
    toast('ok', `${what} added to review. Nothing was moved.`, { label: 'Open review', run: () => openReview(paths[0]) });
  } else if (!r.refused.length) toast('info', paths.length === 1 ? 'Already in review' : 'All of them are already in review', { label: 'Open review', run: () => openReview(paths[0]) });
  if (r.refused.length) toast('error', `${plural(r.refused.length, 'item')} not added. ${r.refused[0].reason}`);
}

/** Shows the review list with one entry highlighted. */
export function openReview(path: Path | null = null) {
  set({ plannerFocus: path ?? [] });
  go('planner');
}
/** Opens the last check before something moves. Nothing happens until it is confirmed there. */
export function moveToBin(paths: Path[]) {
  if (paths.length) set({ cleanup: paths });
}

export const reveal = (path: Path) => attempt(() => call('reveal', { snapshot: get().current!, path }));
export const open = (path: Path) => attempt(() => call('open', { snapshot: get().current!, path }));
export const revealAll = (paths: Path[]) => attempt(() => call('revealAll', { snapshot: get().current!, paths }));
export async function exclude(path: Path) {
  const s = await attempt(() => call('exclude', { snapshot: get().current!, path }));
  if (s) {
    set({ settings: s });
    toast('ok', `Future scans will skip ${path.at(-1)}`, { label: 'Settings', run: () => go('settings') });
  }
}
export async function copy(text: string, n = 1) {
  await navigator.clipboard.writeText(text).then(
    () => toast('ok', n > 1 ? `${count(n)} paths copied` : 'Path copied'),
    () => toast('error', 'The clipboard is not available'),
  );
}
export function absolute(path: Path): string {
  const s = get();
  const root = s.snapshots.find((x) => x.id === s.current)?.root ?? '';
  const sep = s.boot?.separator ?? '/';
  return path.length ? root.replace(/[\\/]$/, '') + sep + path.join(sep) : root;
}
