import { Crosshair, Expand, Hand, House, Maximize, Minus, Plus, Rotate3d, RotateCcw, Shrink, SquareDashedMousePointer, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Button, Dot, Empty, Failed, Skeleton } from '../../components/ui';
import { LABEL } from '../../lib/colors';
import { bytes, count, key, percent, plural } from '../../lib/format';
import { prefetch, useCalm, useQuery, useSize, useTheme } from '../../lib/hooks';
import { setFull, toast, useStore, type Mode } from '../../lib/store';
import { ATTR, type Category, type Metric, type Path } from '../../lib/types';
import { useClicks, type MapActions } from '../clicks';
import { stands, type Cell } from '../layout';
import { reaches } from './model';
import { Stage, type Kind, type Saved } from './stage';

interface Props extends MapActions {
  /** The scanned place. Cameras are remembered per place. */
  place: string;
  snapshot: number; path: Path; selected: Path | null; marked: Path[]; mode: Mode; metric: Metric; cats: Category[]; title: string; rootName: string;
  onUp: () => void;
  onMenu: (p: Path, isDir: boolean, x: number, y: number) => void;
}
const same = (a: Path | null, b: Path | null) => (a === null || b === null ? a === b : key(a) === key(b));

/** The last view of every folder. Lives outside the component, so other pages and maps keep it. */
const memory = new Map<string, Saved>();
/** When graphics were lost lately: one loss is recovered from, repeated ones end 3D. */
let losses: number[] = [];
/** The hint disappears once the map was used. */
let learned = false;

export default function View3D(p: Props) {
  const { snapshot, path, selected, metric, cats } = p;
  const kind = p.mode as Kind;
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const theme = useTheme();
  const calm = useCalm();
  const force = useStore((s) => s.settings.view3d === 'on');
  const [hover, setHover] = useState<Cell | null>(null);
  const tool = useStore((s) => s.tool);
  const full = useStore((s) => s.full);
  const saver = useStore((s) => s.settings.saver3d);
  const clicks = useClicks(p, path);
  const [steps, setSteps] = useState(0);
  const [renew, setRenew] = useState(0);
  const [ready, setReady] = useState(0);

  // The galaxy keeps the surroundings of the open folder; the sunburst is centred on it.
  const [base, setBase] = useState<Path>(() => (path.length < 2 ? [] : path.slice(0, -1)));
  const root = kind === 'galaxy' ? base : path;
  const tree = useQuery('tree', { snapshot, path: root, depth: kind === 'galaxy' ? 4 : 5, maxNodes: 2400, metric, cats }, true);
  const at = tree.of?.path ?? null;
  const data = tree.data;
  useEffect(() => {
    if (kind !== 'galaxy' || !data || !same(at, base) || reaches(data, base, path)) return;
    const next = path.length < 2 ? [] : path.slice(0, -1);
    if (!same(next, base)) setBase(next);
  }, [kind, data, at, base, path]);

  const shown = useRef<{ place: string; data: unknown; stage: Stage } | null>(null);
  /** Keeps the view of the folder that is being left, without a temporary focus on a selection. */
  const remember = (s: Stage) => {
    if (shown.current?.stage !== s) return;
    memory.delete(shown.current.place + key(s.focus));
    memory.set(shown.current.place + key(s.focus), s.before ?? s.save());
    if (memory.size > 200) memory.delete(memory.keys().next().value!);
  };
  const giveUp = useCallback((why: string) => {
    useStore.setState({ flat: true });
    toast('info', why, { label: 'Use 3D anyway', run: () => { useStore.setState((s) => ({ flat: false, settings: { ...s.settings, view3d: 'on' } })); } });
  }, []);

  useEffect(() => {
    let s: Stage;
    try {
      s = new Stage(canvas.current!, labels.current!);
    } catch {
      giveUp('This computer cannot show 3D graphics. Showing the flat map.');
      return;
    }
    if (!useStore.getState().settings.view3d.startsWith('on')) {
      if (s.software) {
        s.dispose();
        giveUp('3D would be slow here because no graphics card is available. Showing the flat map.');
        return;
      }
      s.onSlow = () => giveUp('3D runs slowly on this computer. Showing the flat map.');
    }
    const el = canvas.current!;
    const lost = (e: Event) => {
      e.preventDefault();
      losses = [...losses.filter((t) => Date.now() - t < 120_000), Date.now()];
      if (losses.length > 2) return giveUp('The graphics driver stopped the 3D view repeatedly. Showing the flat map.');
      // A new canvas gets a new context; folder, selection and camera are put back.
      remember(s);
      setTimeout(() => setRenew((n) => n + 1), 300);
    };
    el.addEventListener('webglcontextlost', lost);
    const visible = () => s.wake();
    document.addEventListener('visibilitychange', visible);
    let was = false;
    s.onTrail = setSteps;
    s.onFrame = (moving) => {
      if (box.current) box.current.dataset.moving = String(moving);
      if (was && !moving && rest.current && !drag.current) pointer.current(...rest.current);
      was = moving;
    };
    stage.current = s;
    if (import.meta.env.DEV || !('__TAURI_INTERNALS__' in window)) (window as unknown as { stage: Stage }).stage = s;
    setReady((n) => n + 1);
    return () => {
      el.removeEventListener('webglcontextlost', lost);
      document.removeEventListener('visibilitychange', visible);
      if (!s.lost) remember(s);
      stage.current = null;
      s.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [force, renew]);

  useEffect(() => { stage.current?.setTheme(theme); }, [theme, ready]);
  useEffect(() => { if (stage.current) stage.current.calm = calm; }, [calm, ready]);
  useEffect(() => { if (stage.current) stage.current.saver = !!saver; }, [saver, ready]);
  useEffect(() => { stage.current?.resize(w, h); }, [w, h, ready]);
  useEffect(() => { stage.current?.setMarked(p.marked); }, [p.marked, ready]);
  useEffect(() => { stage.current?.setHover(hover); }, [hover, ready]);

  const place = `${p.place}|${kind}|`;
  // One place decides what the camera does: new data first, then the folder, then the selection.
  useEffect(() => {
    const s = stage.current;
    if (!s || !data || !at || !w || !h) return;
    if (kind === 'sunburst' && !same(at, path)) return;
    const first = shown.current?.stage !== s || shown.current.place !== place;
    const opened = first || !same(s.focus, path);
    if (opened) remember(s);
    if (first || shown.current?.data !== data) {
      if (first) [s.focus, s.selected] = [path, null];
      s.setTree(kind, data, at, metric, at.at(-1) ?? p.rootName, first);
      shown.current = { place, data, stage: s };
    }
    if (!s.has(path)) return;
    if (opened) s.enter(path, first || useStore.getState().moved === 'back' ? memory.get(place + key(path)) : undefined, first);
    if (!same(s.selected, selected)) s.choose(selected, first);
    s.wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, at, place, path, selected, metric, w, h, ready, p.rootName]);

  const act = (e: MouseEvent, hit: () => Cell | null) => {
    setHover(null);
    learned = true;
    clicks(e, hit);
  };

  // ---- Pointer: drag turns, right button or Shift moves, wheel or pinch zooms ----
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  /** A drag must not end as a click. */
  const dragged = useRef(false);
  const drag = useRef<{ x: number; y: number; far: boolean; pan: boolean } | null>(null);
  const local = (e: { clientX: number; clientY: number }) => { const b = canvas.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
  const down = (e: PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.current = { x: e.clientX, y: e.clientY, far: (drag.current?.far ?? false) && fingers.current.size > 1, pan: (tool === 'pan') !== (e.button === 2 || e.button === 1 || e.shiftKey) };
    dragged.current = false;
  };
  // While the scene moves under a resting pointer, what it points at changes.
  const rest = useRef<readonly [number, number] | null>(null);
  const point = (x: number, y: number) => {
    const hit = stage.current?.pick(x, y).cell ?? null;
    setHover((o) => (o && hit && key(o.path) === key(hit.path) && o.kind === hit.kind ? o : hit));
    if (hit?.kind === 'dir') prefetch('inspect', { snapshot, path: hit.path });
  };
  const pointer = useRef(point);
  pointer.current = point;
  const queued = useRef(0);
  useEffect(() => () => cancelAnimationFrame(queued.current), []);
  const move = (e: PointerEvent) => {
    const s = stage.current;
    if (!s) return;
    const f = fingers.current.get(e.pointerId);
    const d = drag.current;
    if (f && d) {
      const [dx, dy] = [e.clientX - f.x, e.clientY - f.y];
      if (fingers.current.size === 2) {
        const other = [...fingers.current].find(([i]) => i !== e.pointerId)![1];
        const [was, is] = [Math.hypot(f.x - other.x, f.y - other.y), Math.hypot(e.clientX - other.x, e.clientY - other.y)];
        const [mx, my] = local({ clientX: (e.clientX + other.x) / 2, clientY: (e.clientY + other.y) / 2 });
        if (was > 8 && is > 8) s.zoom(was / is, mx, my);
        s.pan(dx / 2, dy / 2);
        d.far = true;
      } else if (d.far || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) {
        if (!d.far) stage.current?.mark();
        d.far = true;
        if (hover) setHover(null);
        if (d.pan) s.pan(dx, dy);
        else s.orbit(dx, dy);
      }
      if (d.far) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    const [x, y] = local(e);
    cancelAnimationFrame(queued.current);
    queued.current = requestAnimationFrame(() => {
      rest.current = [x, y];
      point(x, y);
      const el = tip.current;
      if (el) el.style.transform = `translate(${x + 16 + el.offsetWidth > w ? Math.max(4, x - el.offsetWidth - 12) : x + 16}px, ${y + 18 + el.offsetHeight > h ? Math.max(4, y - el.offsetHeight - 10) : y + 18}px)`;
    });
  };
  const release = (e: PointerEvent) => {
    const d = drag.current;
    fingers.current.delete(e.pointerId);
    if (fingers.current.size) return;
    drag.current = null;
    if (d?.far) dragged.current = true;
    if (!d || d.far || e.type === 'pointercancel') return;
    const hit = stage.current?.pick(...local(e));
    if (!hit) return;
    if (e.button === 2) {
      if (hit.cell && hit.cell.kind !== 'rest') {
        p.onMenu(hit.cell.path, hit.cell.kind === 'dir', e.clientX, e.clientY);
      }
    }
  };
  // React attaches wheel listeners passively, which would scroll the page.
  useEffect(() => {
    const el = canvas.current!;
    let last = 0;
    const on = (e: WheelEvent) => {
      e.preventDefault();
      if (e.timeStamp - last > 500) stage.current?.mark();
      last = e.timeStamp;
      const px = e.deltaMode === 1 ? 32 : 1;
      if (e.shiftKey) stage.current?.pan(-(e.deltaX || e.deltaY) * px * 0.6, 0);
      else stage.current?.zoom(Math.exp(Math.max(-120, Math.min(120, e.deltaY * px)) * (e.ctrlKey ? 0.011 : 0.0021)), ...local(e));
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, [renew]);

  const keys = (e: KeyboardEvent) => {
    const s = stage.current;
    if (!s || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = s.members();
    const i = selected ? list.findIndex((c) => stands(c, selected)) : -1;
    const to = (n: number) => list.length && p.onSelect(list[(n + list.length) % list.length].path, false);
    const turn: Record<string, () => void> = { ArrowLeft: () => s.orbit(-40, 0), ArrowRight: () => s.orbit(40, 0), ArrowUp: () => s.orbit(0, -40), ArrowDown: () => s.orbit(0, 40) };
    const run: Record<string, () => void> = {
      ArrowRight: () => to(i + 1), ArrowDown: () => to(i + 1), ArrowLeft: () => to(i < 0 ? -1 : i - 1), ArrowUp: () => to(i < 0 ? -1 : i - 1), Home: () => to(0), End: () => to(-1),
      Enter: () => { if (i < 0) return; if (list[i].kind === 'dir') p.onNavigate(list[i].path); else p.onPreview?.(list[i].path); }, Backspace: p.onUp,
      o: () => useStore.setState({ tool: 'orbit' }), p: () => useStore.setState({ tool: 'pan' }), t: () => { s.mark(); s.above(); },
      '+': () => s.zoom(0.7), '=': () => s.zoom(0.7), '-': () => s.zoom(1 / 0.7), '0': () => s.home(),
    };
    const f = (e.shiftKey && turn[e.key]) || run[e.key];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    f();
  };

  const chosen = selected && stage.current?.members().find((c) => stands(c, selected));
  const nothing = !!data && !tree.loading && !data.children?.length;
  const tipCell = hover;
  const around = tipCell && (tipCell.kind === 'rest' ? tipCell.path : tipCell.path.slice(0, -tipCell.span));
  const view = (f: (s: Stage) => void) => () => { const s = stage.current; if (s) { s.mark(); f(s); } };
  type Tool = { label: string; title: string; icon: typeof Plus; run: () => void; off?: boolean; on?: boolean };
  const tools: Tool[][] = [
    [
      { label: 'Orbit mode', title: 'Drag to turn (O)', icon: Rotate3d, run: () => useStore.setState({ tool: 'orbit' }), on: tool === 'orbit' },
      { label: 'Pan mode', title: 'Drag to move (P)', icon: Hand, run: () => useStore.setState({ tool: 'pan' }), on: tool === 'pan' },
    ],
    [
      { label: 'Zoom in', title: 'Zoom in (+)', icon: Plus, run: view((s) => s.zoom(0.62, undefined, undefined, 0.3)) },
      { label: 'Zoom out', title: 'Zoom out (−)', icon: Minus, run: view((s) => s.zoom(1 / 0.62, undefined, undefined, 0.3)) },
      { label: 'Focus selection', title: selected ? 'Focus on the selection' : 'Focus on the selection: click something first', icon: Crosshair, run: view((s) => s.fit('selection')), off: !selected },
      { label: 'Fit to view', title: 'Fit the open folder into the view', icon: Maximize, run: view((s) => s.fit('focus')) },
      { label: 'Top view', title: 'Look straight from above (T)', icon: SquareDashedMousePointer, run: view((s) => s.above()) },
    ],
    [
      { label: 'Previous view', title: 'Camera back to the previous view', icon: Undo2, run: () => stage.current?.previous(), off: !steps },
      { label: 'Reset camera', title: 'Reset the camera for this folder (0)', icon: RotateCcw, run: view((s) => s.home()) },
      { label: 'Root overview', title: 'Back to the whole scan', icon: House, run: () => { p.onSelect(null, false); if (path.length) p.onNavigate([]); else view((s) => s.home())(); }, off: !path.length && !selected && !steps },
      { label: full ? 'Leave full screen' : 'Full screen', title: full ? 'Leave full screen (Esc)' : 'Full screen (F11)', icon: full ? Shrink : Expand, run: () => setFull(!full), on: full },
    ],
  ];
  return (
    <div ref={box} className="relative h-full min-h-0 w-full overflow-hidden rounded-[10px]" data-testid="storage-map" data-mode={kind} data-3d data-cells={data ? 1 : 0}>
      <canvas
        key={renew} ref={canvas} tabIndex={0} role="application" data-testid="map-surface" className="absolute inset-0 h-full w-full touch-none"
        style={{ cursor: hover ? 'pointer' : tool === 'pan' ? 'move' : 'grab' }}
        aria-label={`${p.title}, 3D ${kind}. Arrow keys move between items, Enter opens, Escape lets go. Shift with the arrow keys turns the view, plus and minus zoom.`}
        onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onPointerLeave={() => { cancelAnimationFrame(queued.current); rest.current = null; setHover(null); }}
        onContextMenu={(e) => e.preventDefault()} onKeyDown={keys}
        onClick={(e) => { if (!dragged.current) act(e, () => stage.current?.pick(...local(e)).cell ?? null); }}
      />
      <div ref={labels} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden />
      {!data && !tree.error && <Skeleton className="absolute inset-0" />}
      {tree.error && <div className="absolute inset-0 bg-bg"><Failed message={tree.error} /></div>}
      {nothing && kind === 'sunburst' && <div className="absolute inset-0 grid"><Empty title={data.attrs & ATTR.unread ? 'This folder could not be read' : 'Nothing takes up space here'} action={cats.length ? <Button onClick={() => useStore.setState({ cats: [] })}>Show every kind</Button> : undefined} /></div>}
      <div ref={tip} role="tooltip" data-testid="map-tooltip" className={`sheet pointer-events-none absolute top-0 left-0 z-10 max-w-[340px] px-3 py-2 ${tipCell ? '' : 'invisible'}`} style={{ borderRadius: 10 }}>
        {tipCell && (
          <>
            <div className="flex items-center gap-2 font-semibold">{tipCell.kind !== 'rest' && <Dot cat={tipCell.cat} />}<span className="truncate">{tipCell.name}</span></div>
            <div className="num text-soft">{tipCell.attrs & ATTR.unread ? 'Size unknown: could not be read' : `${bytes(tipCell.size)}, ${percent(tipCell.share, 1)} of ${around?.at(-1) ?? p.rootName}`}</div>
            <div className="num text-dim">{tipCell.kind === 'rest' ? `${count(tipCell.count)} items too small to draw one by one, listed on the left` : tipCell.kind === 'dir' ? `${plural(tipCell.files, 'file')}, mostly ${LABEL[tipCell.cat].toLowerCase()}` : LABEL[tipCell.cat]}</div>
            <div className="wrap line-clamp-3 text-dim">{tipCell.path.join(' / ')}</div>
          </>
        )}
      </div>
      <div className="glass absolute right-2 bottom-2 flex p-[2px]" style={{ borderRadius: 9 }} role="toolbar" aria-label="Camera">
        {tools.map((g, i) => (
          <span key={i} className={`flex ${i ? 'ml-[3px] border-l border-line pl-[3px]' : ''}`}>
            {g.map(({ label, title, icon: Icon, run, off, on }) => <Button key={label} kind="ghost" icon={<Icon size={14} />} aria-label={label} title={title} aria-pressed={on} disabled={off} onClick={run} />)}
          </span>
        ))}
      </div>
      {!learned && w > 640 && <p className="pointer-events-none absolute right-[372px] bottom-2 left-3 text-[12px] leading-[16px] text-dim">{kind === 'galaxy' ? 'Volume shows size within a folder. ' : 'Angle shows size, each step out is one folder deeper. '}Click selects, double click opens a folder</p>}
      <div className="sr-only" aria-live="polite">{chosen && `${chosen.name}, ${chosen.kind === 'dir' ? 'folder' : 'file'}, ${bytes(chosen.size)}`}</div>
    </div>
  );
}
