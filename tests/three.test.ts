import { describe, expect, it } from 'vitest';
import { account } from '../src/lib/account';
import { datable, fileDate } from '../src/lib/format';
import type { Snapshot, TreeNode } from '../src/lib/types';
import { layoutTreemap, stands } from '../src/viz/layout';
import { buildArcs, buildGalaxy, findStar, project, reaches, unproject } from '../src/viz/three/model';
import { packSpheres } from '../src/viz/three/pack3';
import { Rig } from '../src/viz/three/rig';

const file = (name: string, n: number): TreeNode => ({ name, isDir: false, logical: n, allocated: n, files: 1, cat: 'videos', attrs: 0, modified: 1 });
const dir = (name: string, children: TreeNode[], rest?: number): TreeNode => {
  const n = children.reduce((a, c) => a + c.allocated, rest ?? 0);
  return { name, isDir: true, logical: n, allocated: n, files: 9, cat: 'videos', attrs: 0, modified: 1, children, ...(rest ? { rest: { count: 7, logical: rest, allocated: rest } } : {}) };
};
const tree = dir('root', [dir('a', [file('x', 50), file('y', 30), dir('deep', [file('z', 20)])]), dir('b', [file('w', 60)]), file('f', 25)], 15);

describe('sphere packing', () => {
  const sizes = Array.from({ length: 140 }, (_, i) => 1e9 / (i + 1) ** 1.4);
  const balls = packSpheres(sizes);
  it('never overlaps and stays inside', () => {
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      expect(Math.hypot(a.x, a.y, a.z) + a.r).toBeLessThanOrEqual(0.9301);
      for (let j = 0; j < i; j++) expect(Math.hypot(a.x - balls[j].x, a.y - balls[j].y, a.z - balls[j].z)).toBeGreaterThan(a.r + balls[j].r);
    }
  });
  it('gives volume in proportion to size, and the same picture every time', () => {
    for (const i of [1, 10, 100]) expect((balls[i].r / balls[0].r) ** 3).toBeCloseTo(sizes[i] / sizes[0], 6);
    expect(packSpheres(sizes)).toEqual(balls);
  });
  it('is fast enough to rebuild on every step', () => {
    const t = performance.now();
    packSpheres(sizes.map((s, i) => s + i));
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe('scene model', () => {
  it('keeps every byte, including what is folded together', () => {
    const many = dir('m', Array.from({ length: 400 }, (_, i) => file(`f${i}`, 1000 - i)), 5);
    const g = buildGalaxy(many, [], 'allocated');
    expect(g.root.kids).toHaveLength(140);
    expect(g.root.kids.reduce((a, k) => a + k.cell.size, 0)).toBe(many.allocated);
    expect(g.root.kids.find((k) => k.cell.kind === 'rest')!.cell.count).toBe(400 - 139 + 7);
  });
  it('puts children inside their folder and finds them by path', () => {
    const g = buildGalaxy(tree, ['base'], 'allocated');
    for (const s of g.all) if (s.up) expect(Math.hypot(s.x - s.up.x, s.y - s.up.y, s.z - s.up.z) + s.r).toBeLessThan(s.up.r);
    expect(findStar(g, ['base', 'a', 'x'])!.cell.size).toBe(50);
    expect(findStar(g, ['base'])).toBe(g.root);
    expect(findStar(g, ['base', 'nope'])).toBeNull();
  });
  it('knows when a folder needs its own data', () => {
    expect([reaches(tree, [], ['a']), reaches(tree, [], ['f']), reaches(tree, [], ['c']), reaches(tree, ['q'], ['a'])]).toEqual([true, true, false, false]);
  });
  it('draws exact angles, and opening a folder is reversible', () => {
    const { arcs } = buildArcs(tree, [], 'allocated');
    const a = arcs.find((x) => x.cell.name === 'a')!;
    expect(a.a1 - a.a0).toBeCloseTo((100 / 200) * Math.PI * 2, 9);
    expect(arcs.filter((x) => x.l === 0).reduce((s, x) => s + x.a1 - x.a0, 0)).toBeCloseTo(Math.PI * 2, 9);
    const x = arcs.find((y) => y.cell.name === 'x')!;
    const p = project(x, a);
    // Inside the opened folder the file has its share of that folder.
    expect(p.a1 - p.a0).toBeCloseTo(0.5 * Math.PI * 2, 9);
    expect(p.l).toBe(0);
    const q = unproject(p, a);
    expect([q.a0, q.a1, q.l]).toEqual([expect.closeTo(x.a0, 9), expect.closeTo(x.a1, 9), 1]);
  });
  it('draws a folder that holds only one folder as one, and answers for both', () => {
    const t = dir('r', [dir('one', [dir('two', [file('a', 3), file('b', 2)])])]);
    const c = layoutTreemap(t, [], 400, 300, 'allocated').find((x) => x.depth === 1)!;
    expect([c.name, c.path]).toEqual(['one / two', ['one', 'two']]);
    expect([stands(c, ['one']), stands(c, ['one', 'two']), stands(c, ['two']), stands(c, [])]).toEqual([true, true, false, false]);
  });
});

describe('camera', () => {
  const run = (r: Rig, s: number) => { let n = 0; for (let t = 0; t < s; t += 1 / 60) { n++; if (!r.step(1 / 60)) break; } return n; };
  const start = { x: 0, y: 0, z: 0, theta: 0, phi: 1, d: 300 };
  it('arrives and then rests', () => {
    const r = new Rig(start);
    r.fly({ x: 50, d: 20 });
    expect(run(r, 3)).toBeLessThan(120);
    expect(r.at).toEqual({ ...start, x: 50, d: 20 });
    expect(r.step(1 / 60)).toBe(false);
  });
  it('can be interrupted without a jump', () => {
    const r = new Rig(start);
    r.fly({ x: 100 });
    let last = r.at.x;
    let speed = 0;
    for (let i = 0; i < 90; i++) {
      if (i === 12) r.fly({ x: -100 });
      r.step(1 / 60);
      const v = r.at.x - last;
      // Right after the turn it still coasts the old way, a little slower.
      if (i === 12) expect(v / speed).toBeGreaterThan(0.3);
      expect(Math.abs(v - speed)).toBeLessThan(4);
      [last, speed] = [r.at.x, v];
    }
    expect(r.at.x).toBeLessThan(-95);
  });
  it('zooms towards the pointer and respects its limits', () => {
    const r = new Rig(start);
    [r.minD, r.maxD] = [10, 900];
    r.zoom(0.5, 0.2, 0);
    // The point under the pointer (0.2 distances to the right) stays there.
    expect(r.goal.x + 0.2 * r.goal.d).toBeCloseTo(0.2 * 300, 9);
    r.zoom(1e-9);
    expect(r.goal.d).toBe(10);
    r.zoom(1e9);
    expect(r.goal.d).toBe(900);
  });
  it('survives a change of coordinates', () => {
    const r = new Rig({ ...start, x: 5, d: 40 });
    r.remap({ x: 5, y: 0, z: 0 }, 10, { x: 1, y: 2, z: 3 });
    expect([r.at.x, r.at.y, r.at.z, r.at.d]).toEqual([1, 2, 3, 400]);
  });
});

it('placeholder dates are named as such', () => {
  const now = Date.UTC(2026, 11, 31);
  expect([315532800000, 0, now + 9e9, now - 1].map((t) => datable(t, now))).toEqual([false, false, false, true]);
  expect(fileDate(315532800000)).toBe('No valid date');
});
it('drive accounting never counts shared data twice or invents a remainder', () => {
  const s = { allocated: 410, hardlinkShared: 7 } as Snapshot;
  expect(account({ total: 500, used: 450 }, s)).toMatchObject({ scanned: 403, unseen: 47, over: 0, free: 50 });
  expect(account({ total: 500, used: 400 }, s)).toMatchObject({ unseen: 0, over: 3 });
  expect(account({ total: 500, used: 400 }, null)).toMatchObject({ scanned: 0, unseen: 400 });
});
