import { LinearSRGBColorSpace, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { mix, palette, type Theme } from '../../lib/colors';
import { bytes, key } from '../../lib/format';
import { record } from '../../lib/perf';
import { ATTR, type Metric, type Path, type TreeNode } from '../../lib/types';
import { stands, type Cell } from '../layout';
import { Gpu } from './gpu';
import { buildArcs, buildGalaxy, findStar, idOf, project, ROOT_R, unproject, type Arc, type Galaxy, type Star } from './model';
import { Rig, type View } from './rig';

export type Kind = 'galaxy' | 'sunburst';
const SURFACE = { dark: '#101a24', light: '#f6f9fb' };
const INK = { dark: '#eaf1f6', light: '#12202c' };
const FOV = 38;
const UNKNOWN = ATTR.unread | ATTR.excluded | ATTR.otherVolume;
const HOME: Record<Kind, { theta: number; phi: number }> = { galaxy: { theta: 0.5, phi: 1.18 }, sunburst: { theta: 0, phi: 0.72 } };
const HOLE = 27;
/** Room for the toolbar and the tooltips at the edges, in pixels. */
const PAD = 34;
type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
interface Sphere { x: number; y: number; z: number; r: number }
type Pick3 = Pick_<View, 'x' | 'y' | 'z' | 'd'>;
type Pick_<T, K extends keyof T> = { [P in K]: T[P] };

/** What the pointer is over. `inside` is the open folder's own space. */
export type Pick = { cell: Cell; inside?: false } | { cell: null; inside: boolean };

/** A remembered camera, stored relative to a folder so it survives reloading the scene around it. */
export interface Saved { kind: Kind; path: Path; view: View }

interface LiveArc extends Arc { from: { a0: number; a1: number; l: number }; now: { a0: number; a1: number; l: number }; lit: number; lift: number; leaving: boolean }
interface Label { id: string; text: string; note?: string; x: number; y: number; w: number; pri: number; strong: boolean; above: boolean }

/**
 * Draws one snapshot as nested spheres or stepped rings. Owns no application state: the page
 * tells it what is open and selected, and it reports what was pointed at.
 */
export class Stage {
  readonly rig = new Rig({ x: 0, y: 0, z: 0, ...HOME.galaxy, d: 300 });
  private gpu = new Gpu();
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV, 1, 1, 1000);
  private w = 1;
  private h = 1;
  private theme: Theme = 'dark';
  private kind: Kind = 'galaxy';
  private galaxy: Galaxy | null = null;
  private arcs: LiveArc[] = [];
  private arcBase: Path | null = null;
  private rings = 3;
  private ringsFrom = 3;
  private morph = 1;
  private title = { name: '', size: 0 };
  focus: Path = [];
  selected: Path | null = null;
  /** The camera from before something was selected, for letting go of it again. */
  before: Saved | null = null;
  /** Earlier cameras in this folder, for "previous view". */
  private trail: Saved[] = [];
  /** What the camera shows as long as nobody moves it by hand; reframed when the window changes. */
  private framing: 'home' | 'focus' | 'selection' | null = 'home';
  /** At most 30 pictures a second, to save power or because the computer needs it. */
  saver = false;
  private marked: Path[] = [];
  private hover: string | null = null;
  private raf = 0;
  private last = 0;
  private slow = { ema: 16, n: 0, level: 0 };
  private pool = new Map<string, HTMLDivElement>();
  private fresh = true;
  calm = false;
  /** Called after drawing, with whether the picture still moves. */
  onFrame: (moving: boolean) => void = () => {};
  /** The number of earlier views changed. */
  onTrail: (n: number) => void = () => {};
  /** The computer cannot keep up even at the lowest quality. */
  onSlow: () => void = () => {};
  readonly software: boolean;
  get lost() {
    return this.renderer.getContext().isContextLost();
  }

  constructor(canvas: HTMLCanvasElement, private labels: HTMLElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '');
    this.scene.add(...this.gpu.objects());
  }
  dispose() {
    cancelAnimationFrame(this.raf);
    this.gpu.dispose();
    this.renderer.dispose();
    this.labels.replaceChildren();
  }

  // ---- Input from the page ----

  resize(w: number, h: number) {
    if (!w || !h) return;
    const first = this.w === 1;
    [this.w, this.h] = [w, h];
    this.renderer.setPixelRatio(this.slow.level > 0 ? 1 : Math.min(2, devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.limits();
    if (first) this.home(true);
    else if (this.framing) this.reframe();
    this.wake();
  }
  private reframe() {
    const v = this.framing === 'home' ? { ...HOME[this.kind], ...this.framed(null, HOME[this.kind]) } : this.framed(this.framing === 'selection' ? this.selected : null);
    this.rig.jump(v);
  }
  setTheme(t: Theme) {
    this.theme = t;
    this.gpu.colors(SURFACE[t], INK[t]);
    this.wake();
  }
  setMarked(m: Path[]) {
    this.marked = m;
    this.wake();
  }
  setHover(c: Cell | null) {
    const id = c ? idOf(c) : null;
    if (id === this.hover) return;
    this.hover = id;
    this.wake();
  }

  /** New data, or the same folder with other sizes. The camera stays where it is relative to what is open. */
  setTree(kind: Kind, tree: TreeNode, base: Path, metric: Metric, name: string, first = false) {
    const switched = first || kind !== this.kind || this.fresh;
    this.kind = kind;
    this.title = { name, size: metric === 'logical' ? tree.logical : tree.allocated };
    if (kind === 'galaxy') {
      const next = buildGalaxy(tree, base, metric);
      const old = this.galaxy;
      this.galaxy = next;
      if (old && !switched) {
        const lit = new Map(old.all.map((s) => [s.id, s.lit]));
        for (const s of next.all) s.lit = lit.get(s.id) ?? s.lit;
        // Keep the deepest folder both scenes know in place.
        for (let n = this.focus.length; n >= 0; n--) {
          const [a, b] = [findStar(old, this.focus.slice(0, n)), findStar(next, this.focus.slice(0, n))];
          if (a && b) {
            this.rig.remap(a, b.r / a.r, b);
            break;
          }
        }
      }
    } else this.setArcs(tree, base, metric, switched);
    this.limits();
    if (switched) {
      this.fresh = false;
      this.before = null;
      this.clearTrail();
      this.home(true);
    }
    this.wake();
  }
  /** How far the camera may go: never so far that the picture gets small, never out of reach. */
  private limits() {
    const r = this.rig;
    const flat = this.kind === 'sunburst';
    const small = this.galaxy?.all.reduce((m, s) => Math.min(m, s.r), ROOT_R) ?? 1;
    r.minD = flat ? 14 : Math.max(1e-5, small * 2.4);
    r.maxD = this.distance(ROOT_R) * 1.45;
    [r.minPhi, r.maxPhi] = flat ? [0.001, 1.42] : [0.001, 3.0];
    r.bound = { x: 0, y: 0, z: 0, r: ROOT_R };
  }

  private setArcs(tree: TreeNode, base: Path, metric: Metric, switched: boolean) {
    const { arcs, rings } = buildArcs(tree, base, metric);
    const old = switched ? [] : this.arcs;
    const was = this.arcBase;
    this.ringsFrom = switched ? rings : this.ringsNow();
    this.rings = rings;
    this.arcBase = base;
    const before = new Map(old.filter((a) => !a.leaving).map((a) => [a.id, a]));
    const inward = !!was && base.length > was.length;
    const door = inward ? old.find((a) => !a.leaving && stands(a.cell, base)) : was ? arcs.find((a) => stands(a.cell, was)) : undefined;
    const next = new Map(arcs.map((a) => [a.id, a]));
    this.arcs = arcs.map((a) => {
      const o = before.get(a.id);
      const at = o ? o.now : door && !inward ? project(a, door) : door ? unproject(a, door) : { a0: a.a0, a1: a.a1, l: a.l + 0.6 };
      return { ...a, from: { ...at }, now: { ...at }, lit: o?.lit ?? 1, lift: o?.lift ?? 0, leaving: false };
    });
    for (const o of before.values()) {
      if (next.has(o.id)) continue;
      const to = door ? (inward ? project({ a0: o.a0, a1: o.a1, l: o.l }, door) : unproject({ a0: o.a0, a1: o.a1, l: o.l }, door)) : { a0: o.a0, a1: o.a0, l: o.l };
      this.arcs.push({ ...o, ...to, from: { ...o.now }, leaving: true });
    }
    this.morph = switched || this.calm ? 1 : 0;
    if (this.morph === 1) this.settleArcs();
  }
  private settleArcs() {
    this.arcs = this.arcs.filter((a) => !a.leaving);
    for (const a of this.arcs) a.now = { a0: a.a0, a1: a.a1, l: a.l };
  }

  /** Whether the scene can show this place. False while its data is still loading. */
  has(path: Path): boolean {
    if (this.kind === 'sunburst') return !!this.arcBase && key(this.arcBase) === key(path);
    return !!this.galaxy && !!findStar(this.galaxy, path);
  }

  // ---- Camera ----

  private distance(r: number) {
    const v = Math.atan(Math.tan((FOV / 2) * (Math.PI / 180)) * Math.max(0.3, (this.h - PAD * 2) / this.h));
    return r / Math.sin(Math.min(v, Math.atan(Math.tan(v) * (this.w / this.h))));
  }
  /** The closest camera from which every point is visible, exact for this window and direction. */
  private enclose(points: number[][], theta: number, phi: number): Pick3 {
    const { e, r, u } = this.rig.axes({ x: 0, y: 0, z: 0, d: 1, theta, phi });
    const t = Math.tan((FOV / 2) * (Math.PI / 180));
    const ty = t * Math.max(0.3, (this.h - PAD * 2) / this.h);
    const tx = t * (this.w / this.h) * Math.max(0.3, (this.w - 28) / this.w);
    const at = [0, 1, 2].map((i) => points.reduce((a, p) => a + p[i], 0) / points.length);
    let d = 0;
    for (let k = 0; k < 12; k++) {
      let [x0, x1, y0, y1] = [-Infinity, -Infinity, -Infinity, -Infinity];
      for (const p of points) {
        const q = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
        const [x, y, z] = [r, u, e].map((a) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2]);
        x0 = Math.max(x0, -x / tx + z);
        x1 = Math.max(x1, x / tx + z);
        y0 = Math.max(y0, -y / ty + z);
        y1 = Math.max(y1, y / ty + z);
      }
      d = Math.max(x0, x1, y0, y1);
      const [sx, sy] = [((x1 - x0) / 2) * tx, ((y1 - y0) / 2) * ty];
      for (let i = 0; i < 3; i++) at[i] += r[i] * sx + u[i] * sy;
    }
    return { x: at[0], y: at[1], z: at[2], d };
  }
  private wedge(a0: number, a1: number, l0: number, l1: number): number[][] {
    const n = this.rings;
    const cuts = Math.max(2, Math.ceil((a1 - a0) / 0.14));
    const out: number[][] = [];
    for (let i = 0; i <= cuts; i++) {
      const a = a0 + ((a1 - a0) * i) / cuts;
      for (const [r, y] of [[this.radius(l0, n), this.top(l0, n)], [this.radius(l1 + 1, n), this.top(l1, n)]]) out.push([Math.sin(a) * r, y, -Math.cos(a) * r]);
    }
    return out;
  }
  /** Where the camera has to be to show the open folder, or one thing in it with its contents. */
  private framed(selected: Path | null, dir: { theta: number; phi: number } = this.rig.goal): Pick3 {
    if (this.kind === 'sunburst') {
      const all = this.enclose(this.wedge(0, Math.PI * 2, 0, this.rings - 1), dir.theta, dir.phi);
      const a = selected && this.arcOf(selected);
      if (!a) return all;
      const deep = this.arcs.reduce((m, x) => (!x.leaving && x.cell.path.length >= a.cell.path.length && a.cell.path.every((p, i) => p === x.cell.path[i]) ? Math.max(m, x.l) : m), a.l);
      const b = this.enclose(this.wedge(a.a0, a.a1, a.l, deep), dir.theta, dir.phi);
      // Close enough to read, far enough to see where it belongs.
      return { ...b, d: Math.min(all.d, Math.max(b.d * 1.3, all.d * 0.4)) };
    }
    const g = this.galaxy;
    if (!g) return { x: 0, y: 0, z: 0, d: this.distance(ROOT_R) };
    const s = (selected && this.starOf(selected)) || findStar(g, this.focus) || g.root;
    // A single file fills less of the view than a folder: the point is where it sits.
    const r = s.cell.kind === 'dir' ? s.r * (s === g.root ? 0.97 : 1.02) : Math.max(s.r * 3, (s.up?.r ?? 0) * 0.16);
    return { x: s.x, y: s.y, z: s.z, d: this.distance(r) };
  }
  /** What stands for a path on screen: the entry itself, or the closest one drawn around it. */
  private arcOf(path: Path): LiveArc | undefined {
    const live = this.arcs.filter((x) => !x.leaving);
    for (let n = path.length; n > this.focus.length; n--) {
      const hit = live.find((x) => stands(x.cell, path.slice(0, n)));
      if (hit) return hit;
      const rest = live.find((x) => x.cell.kind === 'rest' && key(x.cell.path) === key(path.slice(0, n - 1)));
      if (rest) return rest;
    }
    return undefined;
  }
  private starOf(path: Path): Star | null {
    const g = this.galaxy;
    if (!g) return null;
    for (let n = path.length; n > this.focus.length; n--) {
      const hit = findStar(g, path.slice(0, n));
      if (hit) return hit;
      const rest = findStar(g, path.slice(0, n - 1))?.kids.find((k) => k.cell.kind === 'rest');
      if (rest) return rest;
    }
    return null;
  }
  private go(v: Partial<View>, now = false) {
    if (now || this.calm) this.rig.jump(v);
    else this.rig.fly(v, 0.42);
    this.wake();
  }

  /** Remembers the present view before something else changes it. */
  mark() {
    const [now, last] = [this.save(), this.trail.at(-1)];
    const near = last && (['x', 'y', 'z', 'd'] as const).every((k) => Math.abs(last.view[k] - now.view[k]) < Math.abs(now.view.d) * 0.02) && Math.abs(last.view.theta - now.view.theta) + Math.abs(last.view.phi - now.view.phi) < 0.02;
    if (near) return;
    this.trail.push(now);
    if (this.trail.length > 60) this.trail.shift();
    this.onTrail(this.trail.length);
  }
  clearTrail() {
    this.trail = [];
    this.onTrail(0);
  }
  /** Back to the camera before the last change. Folder and selection stay. */
  previous() {
    const to = this.trail.pop();
    this.onTrail(this.trail.length);
    if (to) this.restore(to);
  }
  /** Moves so that the open folder or the selection fills the view; the direction stays. */
  fit(which: 'focus' | 'selection' = 'selection') {
    const s = which === 'selection' ? this.selected : null;
    this.framing = s ? 'selection' : 'focus';
    this.go(this.framed(s));
  }
  /** The starting view of the open folder. */
  home(now = false) {
    this.framing = 'home';
    this.before = null;
    this.go({ ...HOME[this.kind], ...this.framed(null, HOME[this.kind]) }, now);
  }
  /** Straight from above: a flat chart with exact angles. */
  above() {
    const dir = { theta: 0, phi: 0.001 };
    this.framing = null;
    this.go({ ...dir, ...this.framed(this.selected, dir) });
  }
  /** Selects or lets go. Letting go brings back the view from before the selection. */
  choose(path: Path | null, now = false) {
    if (path) {
      if (!this.selected) this.before = this.save();
      this.mark();
      this.selected = path;
      this.framing = 'selection';
      this.go(this.framed(path), now);
    } else {
      this.selected = null;
      const to = this.before;
      this.before = null;
      if (to) this.restore(to);
    }
    this.wake();
  }
  /** Shows another folder. `to` is the view it had when the user left it. */
  enter(path: Path, to: Saved | undefined, now: boolean) {
    this.focus = path;
    this.selected = null;
    this.before = null;
    this.clearTrail();
    if (to && this.restore(to, now)) return;
    if (now) this.home(true);
    else this.fit('focus');
  }
  save(): Saved {
    const a = this.kind === 'galaxy' && this.galaxy ? (findStar(this.galaxy, this.focus) ?? this.galaxy.root) : { x: 0, y: 0, z: 0, r: 1 };
    const g = this.rig.goal;
    return { kind: this.kind, path: this.focus, view: { ...g, x: (g.x - a.x) / a.r, y: (g.y - a.y) / a.r, z: (g.z - a.z) / a.r, d: g.d / a.r } };
  }
  restore(s: Saved, now = false): boolean {
    if (s.kind !== this.kind) return false;
    const a = this.kind === 'galaxy' ? this.galaxy && findStar(this.galaxy, s.path) : { x: 0, y: 0, z: 0, r: 1 };
    if (!a) return false;
    this.framing = null;
    this.go({ ...s.view, x: a.x + s.view.x * a.r, y: a.y + s.view.y * a.r, z: a.z + s.view.z * a.r, d: s.view.d * a.r }, now);
    return true;
  }
  orbit(dx: number, dy: number) {
    this.rig.orbit((dx / this.h) * 3.4, (dy / this.h) * 3.4);
    this.settle();
  }
  pan(dx: number, dy: number) {
    const k = (2 * Math.tan((FOV / 2) * (Math.PI / 180))) / this.h;
    this.rig.pan(dx * k, dy * k);
    this.settle();
  }
  zoom(f: number, px = this.w / 2, py = this.h / 2, time?: number) {
    const k = (2 * Math.tan((FOV / 2) * (Math.PI / 180))) / this.h;
    this.rig.zoom(f, (px - this.w / 2) * k, -(py - this.h / 2) * k, time);
    this.settle();
  }
  private settle() {
    this.framing = null;
    if (this.calm) this.rig.jump();
    this.wake();
  }

  // ---- Pointing ----

  private ray(px: number, py: number) {
    const { e, r, u } = this.rig.axes();
    const t = Math.tan((FOV / 2) * (Math.PI / 180));
    const [sx, sy] = [((px / this.w) * 2 - 1) * t * (this.w / this.h), -((py / this.h) * 2 - 1) * t];
    const v = [0, 1, 2].map((i) => r[i] * sx + u[i] * sy - e[i]);
    const l = Math.hypot(v[0], v[1], v[2]);
    const a = this.rig.at;
    return { o: [a.x + e[0] * a.d, a.y + e[1] * a.d, a.z + e[2] * a.d], v: v.map((x) => x / l) };
  }
  pick(px: number, py: number): Pick {
    const { o, v } = this.ray(px, py);
    return this.kind === 'galaxy' ? this.pickStar(o, v) : this.pickArc(o, v);
  }
  private pickStar(o: number[], v: number[]): Pick {
    const g = this.galaxy;
    if (!g) return { cell: null, inside: false };
    const open = findStar(g, this.focus) ?? g.root;
    const hit = (s: Sphere) => {
      const [x, y, z] = [s.x - o[0], s.y - o[1], s.z - o[2]];
      const b = x * v[0] + y * v[1] + z * v[2];
      const c = b * b - (x * x + y * y + z * z - s.r * s.r);
      return c < 0 || b + Math.sqrt(c) < 0 ? Infinity : Math.max(0, b - Math.sqrt(c));
    };
    // One level at a time: only what lies directly in the open folder answers. Opening a folder
    // makes its contents clickable, so a click never lands on something deeper than expected.
    const chosen = this.selected && this.starOf(this.selected);
    let best: Star | null = null;
    let near = Infinity;
    for (const k of open.kids) {
      if (this.hides(k, chosen)) continue;
      const t = hit(k);
      if (t < near) [near, best] = [t, k];
    }
    if (best) return { cell: best.cell };
    return { cell: null, inside: hit(open) < Infinity };
  }
  /** Stands between the camera and the selection. Drawn as a mere outline, and not clickable. */
  private hides(s: Star, chosen: Star | null): boolean {
    if (!chosen || s === chosen || isUnder(chosen, s) || isUnder(s, chosen)) return false;
    const { e } = this.rig.axes();
    const a = this.rig.at;
    const eye = [a.x + e[0] * a.d, a.y + e[1] * a.d, a.z + e[2] * a.d];
    const [c, q] = [chosen, s].map((k) => [k.x - eye[0], k.y - eye[1], k.z - eye[2]]);
    const far = Math.hypot(c[0], c[1], c[2]);
    const along = (q[0] * c[0] + q[1] * c[1] + q[2] * c[2]) / far;
    if (along > far - chosen.r * 0.4 || along < -s.r) return false;
    const side = Math.sqrt(Math.max(0, q[0] ** 2 + q[1] ** 2 + q[2] ** 2 - along * along));
    return side < s.r + (chosen.r * Math.max(0, along)) / far;
  }
  private pickArc(o: number[], v: number[]): Pick {
    let near = Infinity;
    let best: LiveArc | null = null;
    const n = this.ringsNow();
    for (const part of [0, 0.5]) {
      for (let l = 0; l < Math.ceil(n); l++) {
        const y = this.top(l, n) - part * this.thick(n);
        const t = (y - o[1]) / v[1];
        if (!(t > 0) || t >= near) continue;
        const [x, z] = [o[0] + v[0] * t, o[2] + v[2] * t];
        const r = Math.hypot(x, z);
        if (r < this.radius(l, n) || r > this.radius(l + 1, n)) continue;
        const a = (Math.atan2(x, -z) + Math.PI * 2) % (Math.PI * 2);
        const hit = this.arcs.find((c) => !c.leaving && c.l === l && a >= c.a0 && a <= c.a1);
        if (hit) [near, best] = [t, hit];
      }
    }
    if (best) return { cell: best.cell };
    const t = (this.top(-1, n) - o[1]) / v[1];
    return { cell: null, inside: t > 0 && Math.hypot(o[0] + v[0] * t, o[2] + v[2] * t) < HOLE };
  }
  /** Entries directly in the open folder, for moving between them with the keyboard. */
  members(): Cell[] {
    if (this.kind === 'sunburst') return this.arcs.filter((a) => !a.leaving && a.l === 0 && a.cell.kind !== 'rest').map((a) => a.cell);
    const s = this.galaxy && findStar(this.galaxy, this.focus);
    return s ? s.kids.map((k) => k.cell).filter((c) => c.kind !== 'rest') : [];
  }
  /** Number of entries in the scene, and where one of them is on screen. Used by tests. */
  get size() {
    return this.kind === 'galaxy' ? (this.galaxy?.all.length ?? 0) : this.arcs.length;
  }
  where(path: Path): [number, number] | null {
    if (this.kind === 'galaxy') {
      const s = this.galaxy && findStar(this.galaxy, path);
      const p = s && this.toScreen(s.x, s.y, s.z);
      return p ? [p[0], p[1]] : null;
    }
    const a = this.arcs.find((x) => !x.leaving && stands(x.cell, path));
    if (!a) return null;
    const r = (this.radius(a.l, this.rings) + this.radius(a.l + 1, this.rings)) / 2;
    const m = (a.a0 + a.a1) / 2;
    const p = this.toScreen(Math.sin(m) * r, this.top(a.l, this.rings), -Math.cos(m) * r);
    return p ? [p[0], p[1]] : null;
  }

  // ---- Drawing ----

  wake() {
    if (this.raf || document.hidden) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.frame);
  }
  private frame = (now: number) => {
    this.raf = 0;
    const dt = this.last ? (now - this.last) / 1000 : 1 / 60;
    if (this.last && (this.saver || this.slow.level > 1) && now - this.last < 28) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    if (this.last) this.watch(now - this.last);
    this.last = now;
    const t0 = performance.now();
    let moving = this.rig.step(dt);
    if (this.morph < 1) {
      this.morph = Math.min(1, this.morph + dt / 0.55);
      const t = this.morph;
      const k = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      for (const a of this.arcs) for (const f of ['a0', 'a1', 'l'] as const) a.now[f] = a.from[f] + (a[f] - a.from[f]) * k;
      if (this.morph === 1) this.settleArcs();
      moving = true;
    }
    this.place();
    this.gpu.clear();
    const links: number[] = [];
    const fading = this.kind === 'galaxy' ? this.drawGalaxy(links, dt) : this.drawArcs(dt);
    this.gpu.flush(links);
    this.renderer.render(this.scene, this.camera);
    this.drawLabels();
    record('3D frame, processor time', performance.now() - t0);
    this.onFrame(moving || fading);
    if ((moving || fading) && !document.hidden) this.raf = requestAnimationFrame(this.frame);
  };
  /** Slow frames first lower the resolution, then the rate to an even 30, and then end the 3D view. */
  private watch(ms: number) {
    const s = this.slow;
    if (ms > 1000) return;
    record('3D frame, interval while moving', ms);
    s.ema += (ms - s.ema) * 0.1;
    s.n = s.ema > (s.level > 1 || this.saver ? 85 : 36) ? s.n + 1 : 0;
    if (s.n < 24) return;
    s.n = 0;
    s.ema = 16;
    if (s.level++ === 0) this.resize(this.w, this.h);
    else if (s.level > 2) this.onSlow();
  }
  private place() {
    const { e } = this.rig.axes();
    const d = this.rig.at.d;
    this.camera.position.set(e[0] * d, e[1] * d, e[2] * d);
    this.camera.near = d * 0.02;
    this.camera.far = d + ROOT_R * 8;
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
  /** Screen position and distance along the view direction; null behind the camera. */
  private toScreen(x: number, y: number, z: number): [number, number, number] | null {
    const { e, r, u } = this.rig.axes();
    const a = this.rig.at;
    const p = [x - a.x - e[0] * a.d, y - a.y - e[1] * a.d, z - a.z - e[2] * a.d];
    const depth = -(p[0] * e[0] + p[1] * e[1] + p[2] * e[2]);
    if (depth <= a.d * 0.02) return null;
    const f = this.h / 2 / Math.tan((FOV / 2) * (Math.PI / 180)) / depth;
    return [this.w / 2 + (p[0] * r[0] + p[1] * r[1] + p[2] * r[2]) * f, this.h / 2 - (p[0] * u[0] + p[1] * u[1] + p[2] * u[2]) * f, depth];
  }

  private lbl: Label[] = [];
  private drawGalaxy(links: number[], dt: number): boolean {
    const g = this.galaxy;
    this.lbl = [];
    if (!g) return false;
    const colors = palette(this.theme);
    const [bg, ink] = [SURFACE[this.theme], rgb(INK[this.theme])];
    const a = this.rig.at;
    const px = this.h / 2 / Math.tan((FOV / 2) * (Math.PI / 180));
    const open = findStar(g, this.focus) ?? g.root;
    const chosen = this.selected && this.starOf(this.selected);
    const line = new Set<Star>();
    for (let s: Star | null = open; s; s = s.up) line.add(s);
    const shells: { s: Star; d: number; p: number; c: Rgb; a: number }[] = [];
    const ease = 1 - Math.exp(-dt / 0.09);
    let fading = false;
    const put = (s: Star, r: number, p: number, c: Rgb) => this.gpu.balls[p > 70 ? 0 : p > 12 ? 1 : 2].push(s.x - a.x, s.y - a.y, s.z - a.z, r, ...c, s.lit);
    const walk = (s: Star, inside: boolean) => {
      const at = this.toScreen(s.x, s.y, s.z);
      const { e } = this.rig.axes();
      const eye = Math.hypot(s.x - a.x - e[0] * a.d, s.y - a.y - e[1] * a.d, s.z - a.z - e[2] * a.d);
      if (!at && eye > s.r) return;
      const p = eye > s.r ? (s.r / Math.sqrt(eye * eye - s.r * s.r)) * px : Infinity;
      if (at && p < Infinity && (at[0] + p < -8 || at[1] + p < -8 || at[0] - p > this.w + 8 || at[1] - p > this.h + 8)) return;
      if (p < 0.7) return;
      const within = inside || s === open;
      const c = s.cell;
      if (within && s.up === open && this.hides(s, chosen)) {
        s.lit = 0.25;
        shells.push({ s, d: eye, p, c: rgb(colors[c.cat]), a: 0.16 });
        return;
      }
      // Dimmed: outside the open folder, or not the chosen file.
      const want = line.has(s) ? 1 : !within ? 0.2 : chosen && chosen !== s && chosen.up !== s && !isUnder(s, chosen) ? 0.42 : 1;
      if (Math.abs(want - s.lit) > 0.01) {
        s.lit = this.calm ? want : s.lit + (want - s.lit) * ease;
        fading = true;
      } else s.lit = want;
      const marked = this.marked.some((m) => stands(c, m));
      const hot = this.hover === s.id;
      if (hot || marked || s === chosen) shells.push({ s, d: eye, p, c: ink, a: 1 + (marked || s === chosen ? 0.95 : 0.6) });
      if (c.kind === 'dir' && (s.kids.length || s === g.root)) {
        const core = 1 - Math.min(1, Math.max(0, (p - 13) / 22));
        if (core > 0) put(s, s.r * (0.25 + 0.68 * core), p, rgb(mix(bg, colors[c.cat], 0.66)));
        const near = Math.min(1, Math.max(0, (eye / s.r - 1) * 3));
        if (near > 0 && p > 3) shells.push({ s, d: eye, p, c: rgb(colors[c.cat]), a: near * s.lit * (s === g.root ? 0.45 : 1) });
        if (p > 13) for (const k of s.kids) walk(k, within);
      } else {
        const color = c.attrs & UNKNOWN || c.kind === 'rest' ? mix(bg, INK[this.theme], 0.3) : c.kind === 'dir' ? mix(bg, colors[c.cat], 0.66) : colors[c.cat];
        put(s, s.r * 0.97, p, rgb(color));
      }
      if (at && s.up) {
        const rel = s.up === open ? 0 : s.up.up === open ? 1 : line.has(s.up) ? 2 : 3;
        const big = c.kind === 'dir' ? [15, 58, 26, 1e9][rel] : [21, 46, 40, 1e9][rel];
        // Names of things behind the selection would seem to belong to it.
        const aside = chosen && chosen.cell.kind === 'dir' && s !== chosen && !isUnder(s, chosen) && !isUnder(chosen, s);
        if ((p > big && !aside) || hot || s === chosen) {
          const inner = c.kind !== 'dir' && p > 34;
          this.lbl.push({ id: s.id, text: s.label, note: rel === 0 || hot ? bytes(c.size) : undefined, x: at[0], y: inner ? at[1] : at[1] - Math.min(p, this.h / 2 - 30) - 3, w: inner ? p * 1.7 : Math.max(96, Math.min(210, p * 2)), pri: p * [4, 1, 1.5, 0][rel] + (hot || s === chosen ? 1e6 : 0), strong: rel === 0, above: !inner });
        }
      }
    };
    walk(g.root, false);
    for (const s of [open, open.up]) {
      if (!s || s.kids.length > 60) continue;
      for (const k of s.kids) links.push(s.x - a.x, s.y - a.y, s.z - a.z, k.x - a.x, k.y - a.y, k.z - a.z);
    }
    shells.sort((x, y) => y.d - x.d);
    for (const { s, p, c, a: alpha } of shells) this.gpu.shells[p > 170 ? 0 : p > 36 ? 1 : 2].push(s.x - a.x, s.y - a.y, s.z - a.z, s.r * (alpha > 1 ? 1.025 : 1), ...c, alpha);
    return fading;
  }

  private ringsNow() {
    return this.ringsFrom + (this.rings - this.ringsFrom) * this.morph;
  }
  private radius(l: number, n: number) {
    return HOLE + ((ROOT_R - HOLE) / n) * l;
  }
  private thick(n: number) {
    return Math.min(8, 22 / n);
  }
  /** Rings step down from the centre, one step per folder level. */
  private top(l: number, n: number) {
    return (n / 2 - l) * this.thick(n);
  }
  private drawArcs(dt: number): boolean {
    this.lbl = [];
    const colors = palette(this.theme);
    const [bg, ink] = [SURFACE[this.theme], INK[this.theme]];
    const n = this.ringsNow();
    const h = this.thick(n);
    const a = this.rig.at;
    const hot = this.arcs.find((x) => x.id === this.hover && !x.leaving) ?? (this.selected ? this.arcOf(this.selected) : undefined);
    const picked = this.selected ? this.arcOf(this.selected) : undefined;
    const ease = 1 - Math.exp(-dt / 0.07);
    let fading = false;
    const push = (g: { a0: number; a1: number }, r0: number, r1: number, y: number, flag: number, c: Rgb, lit: number) => {
      const span = g.a1 - g.a0;
      // The world moves, not the camera, so numbers near the eye stay exact.
      this.gpu.arcs[span > 0.9 ? 0 : span > 0.12 ? 1 : 2].push(g.a0, g.a1, r0, r1, y - h * 0.86, y, flag, 0, ...c, lit);
    };
    for (const m of this.gpu.arcs) m.mesh.position.set(-a.x, -a.y, -a.z);
    push({ a0: 0, a1: Math.PI * 2 }, 0.01, HOLE - 1.4, this.top(-1, n), 0, rgb(mix(bg, ink, 0.16)), 1);
    for (const s of this.arcs) {
      const { a0, a1, l } = s.now;
      if (l < -0.98 || a1 - a0 < 0.0006 || l > n + 0.4) continue;
      const c = s.cell;
      const above = hot && (s === hot || (c.path.length < hot.cell.path.length && c.path.every((x, i) => x === hot.cell.path[i]) && c.kind !== 'rest'));
      const below = hot && c.path.length > hot.cell.path.length && hot.cell.path.every((x, i) => x === c.path[i]);
      const want = !hot || above || below ? 1 : 0.38;
      const lift = s === hot ? 1 : 0;
      for (const [f, to] of [['lit', want], ['lift', lift]] as const) {
        if (Math.abs(to - s[f]) > 0.01) {
          s[f] = this.calm ? to : s[f] + (to - s[f]) * ease;
          fading = true;
        } else s[f] = to;
      }
      const [r0, r1] = [this.radius(Math.max(-1, l), n), this.radius(l + 1, n)];
      const gap = Math.min(0.9 / Math.max(r0, 8), (a1 - a0) / 5);
      const color = c.attrs & UNKNOWN || c.kind === 'rest' ? mix(bg, INK[this.theme], 0.26) : c.kind === 'dir' ? mix(bg, colors[c.cat], 0.8) : colors[c.cat];
      const marked = s === picked || this.marked.some((m) => stands(c, m));
      push({ a0: a0 + gap / 2, a1: a1 - gap / 2 }, Math.max(0.01, r0), r1 - 0.9, this.top(l, n) + s.lift * h * 0.45, marked || s === hot ? 1 : 0, rgb(color), s.lit);
      if (this.morph < 1 || s.leaving) continue;
      const m = (a0 + a1) / 2;
      const r = (r0 + r1) / 2;
      const y = this.top(l, n) + s.lift * h * 0.45;
      const at = this.toScreen(Math.sin(m) * r, y, -Math.cos(m) * r);
      if (!at) continue;
      const px = this.h / 2 / Math.tan((FOV / 2) * (Math.PI / 180)) / at[2];
      const [len, ring] = [(a1 - a0) * r * px, (r1 - r0) * px];
      if ((Math.min(len, ring * 2) > 30 && Math.min(len, ring) > 13) || s === hot) {
        // Flat across the ring near the sides, along the ring near the front and back.
        const side = Math.abs(Math.sin(m - a.theta));
        const room = Math.max(44, side * ring + (1 - side) * Math.min(len, 170)) + 10;
        this.lbl.push({ id: s.id, text: s.label, note: l === 0 && ring > 44 && room > 60 ? bytes(c.size) : undefined, x: at[0], y: at[1], w: s === hot ? 190 : room, pri: (a1 - a0) * 100 - l * 20 + (s === hot ? 1e6 : 0), strong: l === 0, above: false });
      }
    }
    const mid = this.toScreen(0, this.top(-1, n), 0);
    if (mid) this.lbl.push({ id: '/center', text: this.title.name, note: bytes(this.title.size), x: mid[0], y: mid[1], w: Math.max(60, (HOLE * 1.7 * this.h) / 2 / Math.tan((FOV / 2) * (Math.PI / 180)) / mid[2]), pri: 1e5, strong: true, above: false });
    return fading;
  }

  /** Names as HTML: sharp at any size. The most important come first; any that would overlap wait. */
  private drawLabels() {
    const taken: [number, number, number, number][] = [];
    const used = new Set<string>();
    for (const l of this.lbl.sort((a, b) => b.pri - a.pri)) {
      if (used.size >= Math.min(26, Math.max(8, (this.w * this.h) / 21000))) break;
      const w = Math.min(l.w, Math.max(l.text.length * 6.7, (l.note?.length ?? 0) * 6.2) + 8);
      const h = l.note ? 31 : 17;
      const box: [number, number, number, number] = [l.x - w / 2, l.above ? l.y - h : l.y - h / 2, l.x + w / 2, l.above ? l.y : l.y + h / 2];
      if (l.w < 30 || box[0] < 2 || box[1] < 2 || box[2] > this.w - 2 || box[3] > this.h - 2) continue;
      if (taken.some((t) => box[0] < t[2] + 3 && box[2] > t[0] - 3 && box[1] < t[3] + 1 && box[3] > t[1] - 1)) continue;
      taken.push(box);
      used.add(l.id);
      let el = this.pool.get(l.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'map-label';
        el.append(document.createElement('b'), document.createElement('span'));
        this.pool.set(l.id, el);
        this.labels.append(el);
      }
      const [name, note] = el.children as unknown as [HTMLElement, HTMLElement];
      const text = middle(l.text, Math.floor((w - 4) / 6.5));
      if (name.textContent !== text) name.textContent = text;
      if (note.textContent !== (l.note ?? '')) note.textContent = l.note ?? '';
      el.style.fontWeight = l.strong ? '600' : '500';
      el.style.width = `${w}px`;
      el.style.transform = `translate(${box[0].toFixed(1)}px, ${box[1].toFixed(1)}px)`;
    }
    for (const [id, el] of this.pool) {
      if (used.has(id)) continue;
      el.remove();
      this.pool.delete(id);
    }
  }
}

/** Shortens in the middle: endings such as numbers and types tell names apart. */
export function middle(t: string, room: number): string {
  if (t.length <= room || room < 5) return t;
  const end = Math.ceil((room - 1) * 0.45);
  return `${t.slice(0, room - 1 - end).trimEnd()}…${t.slice(-end).trimStart()}`;
}
function isUnder(s: Star, up: Star): boolean {
  for (let x: Star | null = s; x; x = x.up) if (x === up) return true;
  return false;
}
