import { describe, expect, it } from 'vitest';
import { inkOn, LEGEND, luminance, palette } from '../src/lib/colors';
import { ago, bytes, delta, duration, extension, percent, rootName, setUnits } from '../src/lib/format';
import type { Snapshot, TreeNode } from '../src/lib/types';
import { growthColor } from '../src/viz/GrowthMap';
import { fuzzy, hitArc, hitDot, hitRect, layoutGalaxy, layoutSunburst, layoutTreemap } from '../src/viz/layout';
import { bucketOf, thin, ticks } from '../src/viz/Timeline';

const file = (name: string, n: number): TreeNode => ({ name, isDir: false, logical: n * 2, allocated: n, files: 0, cat: 'videos', attrs: 0, modified: 0 });
const dir = (name: string, children: TreeNode[], rest?: TreeNode['rest']): TreeNode => ({
  name, isDir: true, files: children.length, cat: 'videos', attrs: 0, modified: 0, children, rest,
  allocated: children.reduce((a, c) => a + c.allocated, rest?.allocated ?? 0), logical: children.reduce((a, c) => a + c.logical, rest?.logical ?? 0),
});
const tree = dir('root', [dir('a', [file('big', 600), file('small', 100)]), file('b', 200), file('zero', 0)], { count: 9, logical: 100, allocated: 100 });

describe('treemap', () => {
  const cells = layoutTreemap(tree, ['base'], 1000, 800, 'allocated');
  const area = (n: string) => { const c = cells.find((x) => x.name === n)!; return (c.x1 - c.x0) * (c.y1 - c.y0); };
  it('gives top-level areas proportional to storage', () => {
    // 700 : 200 : 100, within the hairline gaps between cells
    expect(area('a') / area('b')).toBeCloseTo(3.5, 1);
    expect(area('b') / area('9 smaller items')).toBeCloseTo(2, 1);
  });
  it('keeps children inside their folder and paths relative to the open folder', () => {
    const a = cells.find((c) => c.name === 'a')!;
    const big = cells.find((c) => c.name === 'big')!;
    expect(big.path).toEqual(['base', 'a', 'big']);
    expect(big.x0 >= a.x0 && big.x1 <= a.x1 && big.y0 >= a.y0 && big.y1 <= a.y1).toBe(true);
    expect(area('big')).toBeGreaterThan(area('small') * 4);
  });
  it('draws nothing for empty files and finds the deepest cell under the pointer', () => {
    expect(cells.some((c) => c.name === 'zero')).toBe(false);
    const big = cells.find((c) => c.name === 'big')!;
    expect(hitRect(cells, (big.x0 + big.x1) / 2, (big.y0 + big.y1) / 2)?.name).toBe('big');
    expect(hitRect(cells, -5, 5)).toBeNull();
  });
  it('survives a container without size', () => expect(layoutTreemap(tree, [], 0, 0, 'allocated')).toEqual([]));
});

describe('sunburst', () => {
  const cells = layoutSunburst(tree, [], 300, 'allocated');
  it('gives angles proportional to storage at every level', () => {
    const angle = (n: string) => { const c = cells.find((x) => x.name === n)!; return c.a1 - c.a0; };
    expect(angle('a')).toBeCloseTo(Math.PI * 2 * 0.7, 5);
    expect(angle('big')).toBeCloseTo(Math.PI * 2 * 0.6, 5);
  });
  it('hits the arc under the pointer', () => {
    const c = cells.find((x) => x.name === 'big')!;
    const [a, r] = [(c.a0 + c.a1) / 2, (c.r0 + c.r1) / 2];
    expect(hitArc(cells, Math.sin(a) * r, -Math.cos(a) * r)?.name).toBe('big');
    expect(hitArc(cells, 0, 0)).toBeNull();
  });
});

it('treemap, sunburst and galaxy show the same items', () => {
  const names = (l: { name: string }[]) => l.map((c) => c.name).sort();
  const t = names(layoutTreemap(tree, [], 1000, 800, 'allocated'));
  expect(names(layoutSunburst(tree, [], 300, 'allocated'))).toEqual(t);
  const g = layoutGalaxy(tree, [], 600, 'allocated');
  expect(names(g)).toEqual(t);
  const big = g.find((c) => c.name === 'big')!;
  const b = g.find((c) => c.name === 'b')!;
  expect((big.r / b.r) ** 2).toBeCloseTo(3, 0);
  expect(hitDot(g, big.x, big.y)?.name).toBe('big');
});

describe('timeline', () => {
  const s = (iso: string) => ({ id: Date.parse(iso), started: Date.parse(iso) }) as Snapshot;
  const list = ['2026-01-05T08:00', '2026-01-05T20:00', '2026-01-08T08:00', '2026-02-02T08:00'].map(s);
  it('keeps the last real scan of each period', () => {
    expect(thin(list, 'day').map((x) => x.id)).toEqual([list[1].id, list[2].id, list[3].id]);
    expect(thin(list, 'week')).toHaveLength(2);
    expect(thin(list, 'month').map((x) => x.id)).toEqual([list[2].id, list[3].id]);
    expect(thin(list, 'all')).toHaveLength(4);
  });
  it('starts weeks on Monday', () => expect(new Date(bucketOf(Date.parse('2026-01-11T12:00'), 'week')).getDay()).toBe(1));
  it('covers the maximum with few round steps', () => {
    for (const max of [5, 1234, 3.4e9, 9.9e11]) {
      const t = ticks(max, 1024);
      expect(t[0]).toBe(0);
      expect(t.at(-1)!).toBeGreaterThanOrEqual(max);
      expect(t.length).toBeLessThanOrEqual(7);
    }
    expect(ticks(0, 1024)).toEqual([0]);
  });
});

it('growth colours are neutral without change and distinct by direction', () => {
  const same = growthColor(5, 5, 10, 'dark');
  expect(new Set([same, growthColor(5, 15, 10, 'dark'), growthColor(15, 5, 10, 'dark')]).size).toBe(3);
});

it('formats like the engine', () => {
  expect([0, 1, 1536, 250 * 1024 ** 2].map(bytes)).toEqual(['0 bytes', '1 byte', '1.5 KB', '250 MB']);
  expect(delta(-2048)).toBe('−2.0 KB');
  setUnits('decimal');
  expect(bytes(1_500_000)).toBe('1.5 MB');
  setUnits('binary');
  expect([percent(1, 0), percent(1, 3), percent(1, 1e6)]).toEqual(['0%', '33%', '<0.1%']);
  expect([duration(900), duration(75_000)]).toEqual(['0.9 s', '1 min 15 s']);
  expect([extension('a.tar.GZ'), extension('.bashrc'), extension('x.')]).toEqual(['gz', '', '']);
  expect(['C:\\', 'C:\\Users\\me', '/'].map(rootName)).toEqual(['C:', 'me', '/']);
  expect(ago(0, 86_400_000 * 1.5)).toBe('yesterday');
});

it('labels stay readable on every category colour', () => {
  for (const t of ['dark', 'light'] as const) for (const c of LEGEND) {
    const fill = palette(t)[c];
    const [a, b] = [luminance(fill), luminance(inkOn(fill))].sort((x, y) => y - x);
    expect((a + 0.05) / (b + 0.05), `${t} ${c}`).toBeGreaterThan(4);
  }
});

it('ranks palette matches', () => {
  expect(fuzzy('univ', 'Storage Universe')!).toBeGreaterThan(fuzzy('sue', 'Storage Universe')!);
  expect(fuzzy('xyz', 'Storage Universe')).toBeNull();
});
