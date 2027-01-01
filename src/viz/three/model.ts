import { sizeOf, key } from '../../lib/format';
import type { Metric, Path, TreeNode } from '../../lib/types';
import { stands, toDatum, type Cell, type Datum } from '../layout';
import { packSpheres, type Ball } from './pack3';

/** One folder or file in space, in doubles. `lit` fades between 1 and dimmed. */
export interface Star extends Ball { cell: Cell; label: string; up: Star | null; kids: Star[]; id: string; lit: number }
/**
 * What siblings share at the start says nothing: "www.site.com - Film A" and "www.site.com -
 * Film B" become "…Film A" and "…Film B".
 */
export function shortNames(names: string[]): string[] {
  const start = (n: string) => n.slice(0, 9).toLowerCase();
  const groups = new Map<string, string[]>();
  for (const n of names) if (n.length > 14) groups.set(start(n), [...(groups.get(start(n)) ?? []), n]);
  return names.map((n) => {
    const like = groups.get(start(n));
    if (n.length <= 14 || !like || like.length < 2) return n;
    let k = 0;
    while (like.every((x) => x[k] !== undefined && x[k].toLowerCase() === like[0][k].toLowerCase())) k++;
    // Cut at a word, and never leave less than something readable.
    while (k > 0 && /[\p{L}\p{N}]/u.test(n[k - 1] ?? '') && /[\p{L}\p{N}]/u.test(n[k] ?? '')) k--;
    return k >= 9 && n.length - k >= 3 ? `…${n.slice(k).replace(/^[\s\-_.]+/, '')}` : n;
  });
}
export const idOf = (c: Cell) => key(c.path) + (c.kind === 'rest' ? '/*' : '');
export const ROOT_R = 100;
/** More members than this in one folder become a single "smaller items" sphere. */
const MEMBERS = 140;

const packs = new Map<string, Ball[]>();
function packed(sizes: number[]): Ball[] {
  const k = sizes.join();
  let p = packs.get(k);
  if (!p) {
    p = packSpheres(sizes);
    if (packs.size > 3000) packs.clear();
    packs.set(k, p);
  }
  return p;
}

/** Folds the smallest members into the "smaller items" entry, keeping the total exact. */
function fold(kids: Datum[], path: Path, depth: number, whole: number): Datum[] {
  const sorted = [...kids].filter((k) => k.cell.size > 0).sort((a, b) => (a.cell.kind === 'rest' ? 1 : b.cell.kind === 'rest' ? -1 : b.cell.size - a.cell.size));
  if (sorted.length <= MEMBERS) return sorted;
  const [keep, small] = [sorted.slice(0, MEMBERS - 1), sorted.slice(MEMBERS - 1)];
  const size = small.reduce((a, s) => a + s.cell.size, 0);
  const n = small.reduce((a, s) => a + (s.cell.kind === 'rest' ? s.cell.count : 1), 0);
  const cell: Cell = {
    path, name: `${n.toLocaleString('en-US')} smaller items`, kind: 'rest', cat: 'other', size, files: 0, attrs: 0, depth, open: false, count: n, span: 1, modified: 0, share: whole ? size / whole : 0,
  };
  return [...keep, { node: null, kids: [], cell }];
}

export interface Galaxy { root: Star; all: Star[]; base: Path }
export function buildGalaxy(tree: TreeNode, base: Path, metric: Metric): Galaxy {
  const all: Star[] = [];
  const place = (d: Datum, b: Ball, up: Star | null, label = d.cell.name): Star => {
    const s: Star = { ...b, cell: d.cell, label, up, kids: [], id: idOf(d.cell), lit: 1 };
    all.push(s);
    const kids = fold(d.kids, d.cell.path, d.cell.depth + 1, d.cell.size);
    if (kids.length) {
      // The "smaller items" entry can be larger than single members, so sizes are re-sorted for packing.
      const order = kids.map((_, i) => i).sort((i, j) => kids[j].cell.size - kids[i].cell.size);
      const p = packed(order.map((i) => kids[i].cell.size));
      const names = shortNames(kids.map((k) => k.cell.name));
      s.kids = order.map((i, n) => place(kids[i], { x: b.x + p[n].x * b.r, y: b.y + p[n].y * b.r, z: b.z + p[n].z * b.r, r: p[n].r * b.r }, s, names[i]));
    }
    return s;
  };
  const root = place(toDatum(tree, base, 0, metric), { x: 0, y: 0, z: 0, r: ROOT_R }, null);
  return { root, all, base };
}

export function findStar(g: Galaxy, path: Path): Star | null {
  if (key(path) === key(g.base)) return g.root;
  return g.all.find((s) => s.up && stands(s.cell, path)) ?? null;
}

/** Whether the tree shows what is inside `path`, so focusing on it needs no other data. */
export function reaches(tree: TreeNode, base: Path, path: Path): boolean {
  if (path.length < base.length || base.some((b, i) => path[i] !== b)) return false;
  let n: TreeNode | undefined = tree;
  for (const p of path.slice(base.length)) n = n?.children?.find((c) => c.name === p);
  return !!n && (!!n.children?.length || !n.isDir || (n.logical === 0 && n.allocated === 0) || n === tree);
}

// ---- Sunburst ----

export interface Arc { cell: Cell; label: string; id: string; a0: number; a1: number; l: number }
export const LEVELS = 5;
/** Slices thinner than this (about 0.8 degrees) are summed into one, which keeps the total exact. */
const THIN = 0.014;
/** Angles are exact shares of the open folder; levels count outward from the centre. */
export function buildArcs(tree: TreeNode, base: Path, metric: Metric): { arcs: Arc[]; rings: number } {
  const out: Arc[] = [];
  let height = 0;
  const walk = (d: Datum, a0: number, a1: number, l: number) => {
    if (l >= LEVELS || !d.cell.size) return;
    const angle = (x: Datum) => ((a1 - a0) * x.cell.size) / d.cell.size;
    let kids = d.kids.filter((k) => k.cell.size > 0).sort((a, b) => (a.cell.kind === 'rest' ? 1 : b.cell.kind === 'rest' ? -1 : b.cell.size - a.cell.size));
    const thin = kids.filter((k) => k.cell.kind === 'rest' || angle(k) < THIN);
    if (thin.length > 1) {
      const n = thin.reduce((a, k) => a + (k.cell.kind === 'rest' ? k.cell.count : 1), 0);
      const size = thin.reduce((a, k) => a + k.cell.size, 0);
      kids = [...kids.filter((k) => !thin.includes(k)), { node: null, kids: [], cell: { ...thin[0].cell, path: d.cell.path, name: `${n.toLocaleString('en-US')} smaller items`, kind: 'rest', cat: 'other', size, files: 0, attrs: 0, open: false, count: n, span: 1, modified: 0, share: size / d.cell.size } }];
    }
    const names = shortNames(kids.map((k) => k.cell.name));
    let at = a0;
    for (const [i, k] of kids.entries()) {
      const to = at + ((a1 - a0) * k.cell.size) / d.cell.size;
      if (to - at > 0.0012) {
        out.push({ cell: k.cell, label: names[i], id: idOf(k.cell), a0: at, a1: to, l });
        height = Math.max(height, l + 1);
        walk(k, at, to, l + 1);
      }
      at = to;
    }
  };
  walk(toDatum(tree, base, 0, metric), 0, Math.PI * 2, 0);
  return { arcs: out, rings: Math.min(LEVELS, Math.max(2, height)) };
}

/** Where an arc of one view lies in another view opened on `focus` (an arc of the first). */
export function project(a: { a0: number; a1: number; l: number }, focus: { a0: number; a1: number; l: number }) {
  const full = Math.PI * 2;
  const f = (x: number) => Math.min(full, Math.max(0, ((x - focus.a0) / Math.max(1e-9, focus.a1 - focus.a0)) * full));
  return { a0: f(a.a0), a1: f(a.a1), l: a.l - focus.l - 1 };
}
/** The reverse: where an arc of the view opened on `focus` lies in the outer view. */
export function unproject(a: { a0: number; a1: number; l: number }, focus: { a0: number; a1: number; l: number }) {
  const f = (x: number) => focus.a0 + (x / (Math.PI * 2)) * (focus.a1 - focus.a0);
  return { a0: f(a.a0), a1: f(a.a1), l: a.l + focus.l + 1 };
}
export const total = (t: TreeNode, m: Metric) => sizeOf(t, m);
