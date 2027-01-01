import { hierarchy, pack, partition, treemap, treemapSquarify, type HierarchyNode } from 'd3-hierarchy';
import { sizeOf } from '../lib/format';
import type { Category, Metric, Path, TreeNode } from '../lib/types';

/** What every visualisation draws: one flat, positioned entry per visible file or folder. */
export interface Cell {
  path: Path;
  name: string;
  kind: 'dir' | 'file' | 'rest';
  cat: Category;
  size: number;
  files: number;
  attrs: number;
  depth: number;
  /** The folder's contents are drawn inside it. */
  open: boolean;
  /** Entries summed into a "smaller items" cell. */
  count: number;
  /** Folders that only contain one folder are drawn as one: how many names this cell spans. */
  span: number;
  modified: number;
  /** Share of the folder around it, 0 to 1. */
  share: number;
}
export interface RectCell extends Cell { x0: number; y0: number; x1: number; y1: number; header: boolean }
export interface ArcCell extends Cell { a0: number; a1: number; r0: number; r1: number }
export interface DotCell extends Cell { x: number; y: number; r: number }

export interface Datum { node: TreeNode | null; cell: Cell; kids: Datum[] }

/** Whether a cell stands for this path, or for a folder that contains nothing but this one. */
export const stands = (c: Cell, p: Path) =>
  c.kind !== 'rest' && p.length <= c.path.length && p.length > c.path.length - c.span && p.every((x, i) => x === c.path[i]);

export function toDatum(first: TreeNode, at: Path, depth: number, metric: Metric, around = 0): Datum {
  let [n, path, span] = [first, at, 1];
  while (depth > 0 && n.children?.length === 1 && !n.rest && n.children[0].children?.length) {
    n = n.children[0];
    path = [...path, n.name];
    span++;
  }
  const size = sizeOf(n, metric);
  const kids = (n.children ?? []).map((c) => toDatum(c, [...path, c.name], depth + 1, metric, size));
  if (n.rest && kids.length && sizeOf(n.rest, metric) > 0) {
    kids.push({
      node: null, kids: [],
      cell: {
        path, name: `${n.rest.count.toLocaleString('en-US')} smaller items`, kind: 'rest', cat: 'other',
        size: sizeOf(n.rest, metric), files: 0, attrs: 0, depth: depth + 1, open: false, count: n.rest.count,
        span: 1, modified: 0, share: size ? sizeOf(n.rest, metric) / size : 0,
      },
    });
  }
  return {
    node: n, kids,
    cell: {
      path, name: span > 1 ? path.slice(-span).join(' / ') : n.name, kind: n.isDir ? 'dir' : 'file', cat: n.cat, size, files: n.files,
      attrs: n.attrs, depth, open: kids.length > 0, count: 0, span, modified: n.modified, share: around ? size / around : 1,
    },
  };
}

function build(tree: TreeNode, base: Path, metric: Metric): HierarchyNode<Datum> {
  return hierarchy(toDatum(tree, base, 0, metric), (d) => d.kids)
    .sum((d) => (d.kids.length ? 0 : d.cell.size))
    .sort((a, b) => (a.data.cell.kind === 'rest' ? 1 : b.data.cell.kind === 'rest' ? -1 : (b.value ?? 0) - (a.value ?? 0)));
}

export const HEADER = 17;

export function layoutTreemap(tree: TreeNode, base: Path, w: number, h: number, metric: Metric): RectCell[] {
  if (w < 4 || h < 4) return [];
  const root = treemap<Datum>()
    .tile(treemapSquarify.ratio(1.25))
    .size([w, h])
    .paddingInner((n) => (n.depth === 0 ? 3 : 1))
    .paddingOuter((n) => (n.depth === 0 ? 0 : 2))
    .paddingTop((n) => (n.depth === 0 ? 0 : fits(n) ? HEADER : 2))
    .round(false)(build(tree, base, metric));
  const out: RectCell[] = [];
  root.each((n) => {
    if (n.depth === 0) return;
    if (n.x1 - n.x0 < 0.5 || n.y1 - n.y0 < 0.5) return;
    out.push({ ...n.data.cell, x0: n.x0, y0: n.y0, x1: n.x1, y1: n.y1, header: n.data.cell.open && fits(n) });
  });
  return out;
}
const fits = (n: unknown) => {
  const r = n as { x0: number; x1: number; y0: number; y1: number };
  return r.x1 - r.x0 > 52 && r.y1 - r.y0 > 38;
};

/** Topmost cell under a point: the deepest one that contains it. */
export function hitRect(cells: RectCell[], x: number, y: number): RectCell | null {
  let best: RectCell | null = null;
  for (const c of cells) if (x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1 && (!best || c.depth >= best.depth)) best = c;
  return best;
}

export const RINGS = 5;
export function layoutSunburst(tree: TreeNode, base: Path, radius: number, metric: Metric): ArcCell[] {
  const root = partition<Datum>()(build(tree, base, metric));
  const hole = radius * 0.27;
  // Shallow folders use the full radius instead of leaving empty rings.
  const rings = Math.min(RINGS, Math.max(2, root.height));
  const ring = (radius - hole) / rings;
  const out: ArcCell[] = [];
  root.each((n) => {
    if (n.depth === 0 || n.depth > RINGS) return;
    const [a0, a1] = [n.x0 * Math.PI * 2, n.x1 * Math.PI * 2];
    const r0 = hole + (n.depth - 1) * ring;
    if ((a1 - a0) * r0 < 0.6) return;
    out.push({ ...n.data.cell, a0, a1, r0, r1: r0 + ring - 1.5 });
  });
  return out;
}
export function hitArc(cells: ArcCell[], dx: number, dy: number): ArcCell | null {
  const r = Math.hypot(dx, dy);
  const a = (Math.atan2(dx, -dy) + Math.PI * 2) % (Math.PI * 2);
  return cells.find((c) => r >= c.r0 && r <= c.r1 + 1.5 && a >= c.a0 && a <= c.a1) ?? null;
}

export function layoutGalaxy(tree: TreeNode, base: Path, size: number, metric: Metric): DotCell[] {
  const root = pack<Datum>()
    .size([size, size])
    // Gaps add area that is not storage, so inside clusters they stay hairline thin.
    .padding((n) => (n.depth === 0 ? size * 0.015 : 0.4))(build(tree, base, metric));
  const out: DotCell[] = [];
  root.each((n) => {
    if (n.depth > 0 && n.r > 0.4) out.push({ ...n.data.cell, x: n.x, y: n.y, r: n.r });
  });
  return out;
}
export function hitDot(cells: DotCell[], x: number, y: number): DotCell | null {
  let best: DotCell | null = null;
  for (const c of cells) if (Math.hypot(c.x - x, c.y - y) <= c.r && (!best || c.depth > best.depth)) best = c;
  return best;
}

export function dominant(tree: TreeNode | null, metric: Metric): Category {
  const sum = new Map<Category, number>();
  for (const c of tree?.children ?? []) if (c.cat !== 'other') sum.set(c.cat, (sum.get(c.cat) ?? 0) + sizeOf(c, metric));
  return [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'documents';
}

/** Case-insensitive subsequence score for the command palette; null when it does not match. */
export function fuzzy(needle: string, text: string): number | null {
  const n = needle.toLowerCase().trim();
  const t = text.toLowerCase();
  if (!n) return 0;
  const i = t.indexOf(n);
  if (i >= 0) return 1000 - i - (t.length - n.length) * 0.1;
  let at = -1;
  let score = 0;
  for (const ch of n) {
    const next = t.indexOf(ch, at + 1);
    if (next < 0) return null;
    score += next === at + 1 ? 3 : 1;
    at = next;
  }
  return score;
}
