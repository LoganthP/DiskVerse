import { Maximize2, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { LABEL } from '../lib/colors';
import { bytes, count, fileDate, key, percent, plural, sizeOf } from '../lib/format';
import { useCalm, useSize, useTheme } from '../lib/hooks';
import { record } from '../lib/perf';
import { useStore, type Mode, type Tint } from '../lib/store';
import { ATTR, type Metric, type Path, type TreeNode } from '../lib/types';
import { Button, Dot } from '../components/ui';
import { useClicks, type MapActions } from './clicks';
import { drawGalaxy, drawSunburst, drawTreemap, identity, outline, type Camera } from './draw';
import {
  hitArc, hitDot, hitRect, layoutGalaxy, layoutSunburst, layoutTreemap, stands, type ArcCell, type Cell, type DotCell, type RectCell,
} from './layout';

type AnyCell = RectCell | ArcCell | DotCell;
const id = (c: Cell) => key(c.path) + c.kind;
const ease = (t: number) => 1 - (1 - t) ** 3;
const DURATION = 380;

interface Box { x: number; y: number; w: number; h: number }
const lerp = (a: Box, b: Box, t: number): Box => ({
  x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t,
});
const boxOf = (c: RectCell | DotCell): Box =>
  'x0' in c ? { x: c.x0, y: c.y0, w: c.x1 - c.x0, h: c.y1 - c.y0 } : { x: c.x - c.r, y: c.y - c.r, w: c.r * 2, h: c.r * 2 };

export interface MapProps extends MapActions {
  tree: TreeNode;
  base: Path;
  mode: Mode;
  metric: Metric;
  marked: Path[];
  tint?: Tint;
  title: string;
  onUp?: () => void;
  onMenu?: (p: Path, isDir: boolean, x: number, y: number) => void;
  controls?: boolean;
}

const clamp = (c: Camera, w: number, h: number): Camera => {
  const lim = (v: number, size: number) => Math.min(0, Math.max(size - size * c.k, v));
  return c.k <= 1 ? identity : { k: c.k, x: lim(c.x, w), y: lim(c.y, h) };
};
/** The last camera of every folder, for coming back to it. */
const views = new Map<string, Camera>();

export function StorageMap(p: MapProps) {
  const { tree, base, mode, metric, tint = 'kind' } = p;
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const main = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const calm = useCalm();
  const [hover, setHover] = useState<AnyCell | null>(null);
  const [cam, setCam] = useState<Camera>(identity);
  const total = sizeOf(tree, metric);

  const cells = useMemo<AnyCell[]>(() => {
    if (!w || !h) return [];
    if (mode === 'treemap') return layoutTreemap(tree, base, w, h, metric);
    if (mode === 'sunburst') return layoutSunburst(tree, base, Math.min(w, h) / 2 - 8, metric);
    const size = Math.min(w, h) - 12;
    return layoutGalaxy(tree, base, size, metric).map((c) => ({ ...c, x: c.x + (w - size) / 2, y: c.y + (h - size) / 2 }));
  }, [tree, base, mode, metric, w, h]);

  const paint = useCallback(
    (ctx: CanvasRenderingContext2D, list: AnyCell[], c: Camera, lit: Set<string> | null = null) => {
      if (mode === 'treemap') drawTreemap(ctx, list as RectCell[], c, w, h, theme, tint);
      else if (mode === 'sunburst') drawSunburst(ctx, list as ArcCell[], w, h, theme, lit);
      else drawGalaxy(ctx, list as DotCell[], c, w, h, theme);
    },
    [mode, w, h, theme, tint],
  );

  // What was on screen before the last change, for the zoom between folders.
  const last = useRef<{ cells: AnyCell[]; base: Path; mode: Mode; w: number; h: number } | null>(null);
  const frame = useRef(0);
  const busy = useRef(false);
  const camRef = useRef(cam);
  camRef.current = cam;

  // The camera of the flat maps: `wanted` is where it is going, `cam` where it is.
  const wanted = useRef<Camera>(identity);
  const before2 = useRef<Camera | null>(null);
  const flight = useRef(0);
  const viewKey = (b: Path) => `${mode}|${key(b)}`;
  const glide = useCallback((to: Camera) => {
    cancelAnimationFrame(flight.current);
    wanted.current = to;
    if (calm) return setCam(to);
    const from = camRef.current;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = ease(Math.min(1, (now - t0) / 300));
      const f = (a: number, b: number) => a + (b - a) * t;
      setCam(t < 1 ? { k: f(from.k, to.k), x: f(from.x, to.x), y: f(from.y, to.y) } : to);
      if (t < 1) flight.current = requestAnimationFrame(step);
    };
    flight.current = requestAnimationFrame(step);
  }, [calm]);
  const hand = (to: Camera) => {
    cancelAnimationFrame(flight.current);
    wanted.current = to;
    setCam(to);
  };
  useEffect(() => () => cancelAnimationFrame(flight.current), []);

  const surface = useCallback((el: HTMLCanvasElement | null) => {
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return null;
    const d = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== w * d || el.height !== h * d) {
      el.width = w * d;
      el.height = h * d;
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return ctx;
  }, [w, h]);

  /** The hovered arc and every folder above it stay lit while the rest steps back. */
  const lit = useMemo(() => {
    if (mode !== 'sunburst' || !hover) return null;
    const s = new Set<string>([id(hover)]);
    for (let i = base.length + 1; i < hover.path.length; i++) s.add(`${key(hover.path.slice(0, i))}dir`);
    if (hover.kind === 'rest') s.add(`${key(hover.path)}dir`);
    return s;
  }, [mode, hover, base]);

  useLayoutEffect(() => {
    if (!w || !h || !cells.length) {
      surface(main.current);
      return;
    }
    const before = last.current;
    last.current = { cells, base, mode, w, h };
    const moved = before && key(before.base) !== key(base) && before.mode === mode && before.w === w && before.h === h;
    cancelAnimationFrame(frame.current);
    busy.current = false;
    if (!moved || calm) {
      const t = performance.now();
      const ctx = surface(main.current);
      if (ctx) paint(ctx, cells, camRef.current, lit);
      record('Drawing the flat map', performance.now() - t);
      return;
    }
    before2.current = null;
    views.set(viewKey(before.base), wanted.current);
    wanted.current = identity;
    setCam(identity);
    setHover(null);
    busy.current = true;
    const t0 = performance.now();
    const finish = () => {
      busy.current = false;
      const ctx = surface(main.current);
      if (ctx) paint(ctx, cells, identity);
      const kept = useStore.getState().moved === 'back' && views.get(viewKey(base));
      if (kept && kept.k > 1) glide(kept);
    };

    if (mode === 'sunburst') {
      const old = new Map((before.cells as ArcCell[]).map((c) => [id(c), c]));
      const step = (now: number) => {
        const t = ease(Math.min(1, (now - t0) / DURATION));
        const ctx = surface(main.current);
        if (!ctx) return;
        const alpha = new Map<string, number>();
        const at = (cells as ArcCell[]).map((c) => {
          const o = old.get(id(c));
          alpha.set(id(c), o ? 1 : t);
          const s = o ?? { a0: c.a0, a1: c.a1, r0: c.r1, r1: c.r1 };
          const f = (a: number, b: number) => a + (b - a) * t;
          return { ...c, a0: f(s.a0, c.a0), a1: f(s.a1, c.a1), r0: f(s.r0, c.r0), r1: f(s.r1, c.r1) };
        });
        drawSunburst(ctx, at, w, h, theme, null, alpha);
        if (now - t0 < DURATION) frame.current = requestAnimationFrame(step);
        else finish();
      };
      frame.current = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame.current);
    }

    // Both folders are rendered once; the animation only scales two bitmaps.
    const shot = (list: AnyCell[]) => {
      const el = document.createElement('canvas');
      const ctx = surface(el);
      if (ctx) paint(ctx, list, identity);
      return el;
    };
    const [oldImg, newImg] = [shot(before.cells), shot(cells)];
    const inward = base.length > before.base.length;
    const [outer, target] = inward ? [before.cells, key(base)] : [cells, key(before.base.slice(0, base.length + 1))];
    const hit = outer.find((c) => c.kind === 'dir' && (key(c.path) === target || stands(c, target.split('/')))) as RectCell | DotCell | undefined;
    const full: Box = { x: 0, y: 0, w, h };
    const r = hit ? boxOf(hit) : { x: w * 0.3, y: h * 0.3, w: w * 0.4, h: h * 0.4 };
    const step = (now: number) => {
      const raw = Math.min(1, (now - t0) / DURATION);
      const t = ease(raw);
      const ctx = surface(main.current);
      if (!ctx) return;
      const c = inward ? lerp(r, full, t) : lerp(full, r, t);
      // The outer view is placed so that the inner folder's rectangle coincides with `c`.
      const [sx, sy] = [c.w / r.w, c.h / r.h];
      ctx.globalAlpha = inward ? 1 - t * 0.9 : 1;
      ctx.drawImage(inward ? oldImg : newImg, c.x - r.x * sx, c.y - r.y * sy, w * sx, h * sy);
      ctx.globalAlpha = inward ? Math.min(1, raw * 1.6) : 1 - t;
      ctx.drawImage(inward ? newImg : oldImg, c.x, c.y, c.w, c.h);
      ctx.globalAlpha = 1;
      if (raw < 1) frame.current = requestAnimationFrame(step);
      else finish();
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, theme, paint, surface]);

  useEffect(() => {
    if (busy.current) return;
    const ctx = surface(main.current);
    if (ctx) paint(ctx, cells, cam, lit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cam, lit]);

  /** The entry itself, or the closest thing drawn around it when it is too small to be drawn. */
  const standIns = useMemo(() => new Set(p.marked.map((m) => {
    for (let n = m.length; n > base.length; n--) {
      const hit = cells.find((c) => stands(c, m.slice(0, n))) ?? cells.find((c) => c.kind === 'rest' && key(c.path) === key(m.slice(0, n - 1)));
      if (hit) return hit;
    }
    return null;
  })), [p.marked, cells, base]);
  const isMarked = useCallback((c: AnyCell) => standIns.has(c), [standIns]);

  // Selecting something small moves closer; letting go returns to where the camera was.
  const one = p.marked.length === 1 && p.controls !== false ? key(p.marked[0]) : '';
  useEffect(() => {
    if (busy.current || mode === 'sunburst' || !w || !h) return;
    if (!one) {
      if (before2.current) glide(before2.current);
      before2.current = null;
      return;
    }
    const c = [...standIns][0] as RectCell | DotCell | null | undefined;
    if (!c) return;
    const b = boxOf(c);
    const at = wanted.current;
    const [bw, bh] = [b.w * at.k, b.h * at.k];
    const [x, y] = [b.x * at.k + at.x, b.y * at.k + at.y];
    const seen = x > -4 && y > -4 && x + bw < w + 4 && y + bh < h + 4;
    if (seen && Math.min(bw, bh) >= 54) return;
    if (!before2.current) before2.current = at;
    const k = Math.min(24, Math.max(1, at.k, Math.min(150 / Math.min(b.w, b.h), (w * 0.6) / b.w, (h * 0.6) / b.h)));
    glide(clamp({ k, x: w / 2 - (b.x + b.w / 2) * k, y: h / 2 - (b.y + b.h / 2) * k }, w, h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one, standIns]);
  useEffect(() => {
    const ctx = surface(over.current);
    if (!ctx) return;
    if (p.marked.length) for (const c of cells) if (isMarked(c)) outline(ctx, c, cam, w, h, theme, true);
    if (hover) outline(ctx, hover, cam, w, h, theme, false);
  }, [cells, hover, isMarked, cam, w, h, theme, surface]);

  const zoom = useCallback((factor: number, px = w / 2, py = h / 2) => {
    const c = wanted.current;
    const k = Math.min(24, Math.max(1, c.k * factor));
    const f = k / c.k;
    glide(clamp({ k, x: px - (px - c.x) * f, y: py - (py - c.y) * f }, w, h));
  }, [w, h, glide]);

  // React attaches wheel listeners passively, which would scroll the page.
  useEffect(() => {
    const el = over.current;
    if (!el || mode === 'sunburst') return;
    const on = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * 0.0016), e.clientX - b.left, e.clientY - b.top);
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, [zoom, mode]);

  const at = (e: { clientX: number; clientY: number }): AnyCell | null => {
    const b = over.current!.getBoundingClientRect();
    const [sx, sy] = [e.clientX - b.left, e.clientY - b.top];
    if (mode === 'sunburst') return hitArc(cells as ArcCell[], sx - w / 2, sy - h / 2);
    const [x, y] = [(sx - cam.x) / cam.k, (sy - cam.y) / cam.k];
    return mode === 'treemap' ? hitRect(cells as RectCell[], x, y) : hitDot(cells as DotCell[], x, y);
  };

  const drag = useRef<{ x: number; y: number; cam: Camera; moved: boolean } | null>(null);
  const down = (e: PointerEvent) => {
    if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, cam, moved: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (d && cam.k > 1 && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) {
      if (!d.moved) over.current?.setPointerCapture(e.pointerId);
      d.moved = true;
      const lim = (v: number, size: number) => Math.min(0, Math.max(size - size * cam.k, v));
      hand({ k: cam.k, x: lim(d.cam.x + e.clientX - d.x, w), y: lim(d.cam.y + e.clientY - d.y, h) });
      return;
    }
    if (busy.current) return;
    const c = at(e);
    if (c !== hover) setHover(c);
    const el = tip.current;
    if (el && c) {
      const b = over.current!.getBoundingClientRect();
      const [x, y] = [e.clientX - b.left, e.clientY - b.top];
      el.style.transform = `translate(${x + 14 + el.offsetWidth > w ? Math.max(4, x - el.offsetWidth - 10) : x + 14}px, ${y + 16 + el.offsetHeight > h ? Math.max(4, y - el.offsetHeight - 8) : y + 16}px)`;
    }
  };

  const clicks = useClicks(p, base);
  const click = (e: MouseEvent) => {
    const moved = drag.current?.moved;
    drag.current = null;
    if (moved || busy.current) return;
    const b = over.current!.getBoundingClientRect();
    if (mode === 'sunburst' && Math.hypot(e.clientX - b.left - w / 2, e.clientY - b.top - h / 2) < (Math.min(w, h) / 2 - 8) * 0.27) {
      if (e.detail === 2) p.onUp?.();
      else if (e.detail === 1) clicks(e, () => null);
      return;
    }
    clicks(e, () => at(e));
  };

  const siblings = useMemo(() => cells.filter((c) => c.depth === 1 && c.kind !== 'rest'), [cells]);
  const keys = (e: KeyboardEvent) => {
    const i = siblings.findIndex(isMarked);
    const to = (n: number) => siblings.length && p.onSelect(siblings[(n + siblings.length) % siblings.length].path, false);
    const act: Record<string, () => void> = {
      ArrowRight: () => to(i + 1), ArrowDown: () => to(i + 1),
      ArrowLeft: () => to(i < 0 ? -1 : i - 1), ArrowUp: () => to(i < 0 ? -1 : i - 1),
      Home: () => to(0), End: () => to(-1),
      Enter: () => { const c = siblings[i]; if (c?.kind === 'dir') p.onNavigate(c.path); else if (c) p.onPreview?.(c.path); },
      Backspace: () => p.onUp?.(),
      '+': () => zoom(1.5), '=': () => zoom(1.5), '-': () => zoom(1 / 1.5), '0': () => glide(identity),
    };
    if (act[e.key] && !e.altKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      act[e.key]();
    }
  };
  const chosen = siblings.find(isMarked);

  return (
    <div ref={box} className="relative h-full min-h-0 w-full overflow-hidden rounded-[10px]" data-testid="storage-map" data-mode={mode} data-cells={cells.length}>
      <canvas ref={main} className="absolute inset-0 h-full w-full" aria-hidden />
      <canvas
        ref={over} tabIndex={0} role="application" data-testid="map-surface"
        aria-label={`${p.title}. Use the arrow keys to move between items, Enter to open a folder and Backspace to go up.`}
        className="absolute inset-0 h-full w-full"
        style={{ cursor: cam.k > 1 && drag.current ? 'grabbing' : hover && hover.kind !== 'file' ? 'pointer' : 'default' }}
        onPointerDown={down} onPointerMove={move} onPointerLeave={() => setHover(null)} onClick={click} onKeyDown={keys}
        onContextMenu={(e) => {
          e.preventDefault();
          const c = at(e);
          if (c && c.kind !== 'rest') {
            p.onSelect(c.path, false);
            p.onMenu?.(c.path, c.kind === 'dir', e.clientX, e.clientY);
          }
        }}
      />
      {mode === 'sunburst' && w > 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div style={{ width: (Math.min(w, h) / 2 - 8) * 0.48 }}>
            <div className="truncate font-semibold">{hover ? hover.name : p.title}</div>
            <div className="num text-[17px] font-semibold tracking-tight">{bytes(hover ? hover.size : total)}</div>
            <div className="text-dim">{hover ? percent(hover.size, total) : base.length ? 'Double click to go up' : 'Whole scan'}</div>
          </div>
        </div>
      )}
      <div
        ref={tip} role="tooltip" data-testid="map-tooltip"
        className={`sheet pointer-events-none absolute top-0 left-0 z-10 max-w-[340px] rounded-[10px] px-3 py-2 ${hover ? '' : 'invisible'}`}
        style={{ borderRadius: 10 }}
      >
        {hover && (
          <>
            <div className="flex items-center gap-2 font-semibold">
              {hover.kind !== 'rest' && <Dot cat={hover.cat} />}
              <span className="truncate">{hover.name}</span>
            </div>
            <div className="num text-soft">
              {hover.attrs & ATTR.unread ? 'Size unknown: could not be read' : `${bytes(hover.size)}, ${percent(hover.size, total)} of this folder`}
              {hover.kind === 'dir' && `, ${plural(hover.files, 'file')}`}
            </div>
            <div className="text-dim">
              {hover.kind === 'rest' ? `${count(hover.count)} items too small to draw one by one` : hover.kind === 'file' ? LABEL[hover.cat] : `Mostly ${LABEL[hover.cat].toLowerCase()}`}
              {tint === 'age' && hover.kind !== 'rest' && `, ${hover.kind === 'dir' ? 'newest file' : 'modified'} ${fileDate(hover.modified).replace(/^No/, 'no')}`}
            </div>
            <div className="wrap line-clamp-3 text-dim">{hover.path.join(' / ')}</div>
          </>
        )}
      </div>
      {p.controls !== false && mode !== 'sunburst' && (
        <div className="glass absolute right-2 bottom-2 flex rounded-[9px] p-[2px]" style={{ borderRadius: 9 }}>
          <Button kind="ghost" icon={<Minus size={14} />} aria-label="Zoom out" disabled={cam.k === 1} onClick={() => zoom(1 / 1.6)} />
          <Button kind="ghost" icon={<Maximize2 size={13} />} aria-label="Reset zoom" disabled={cam.k === 1} onClick={() => glide(identity)} />
          <Button kind="ghost" icon={<Plus size={14} />} aria-label="Zoom in" onClick={() => zoom(1.6)} />
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {chosen && `${chosen.name}, ${chosen.kind === 'dir' ? 'folder' : 'file'}, ${bytes(chosen.size)}`}
      </div>
    </div>
  );
}
