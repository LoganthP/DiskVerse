import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scanName, isWhole } from '../src/lib/format';
import { navigate, goBack, pick, select, selectSnapshot, useStore } from '../src/lib/store';
import type { Snapshot } from '../src/lib/types';
import { isPath } from '../src/components/Palette';
import { columns } from '../src/views/Ages';
import { useClicks, type MapActions } from '../src/viz/clicks';
import type { Cell } from '../src/viz/layout';
import { buildArcs, shortNames } from '../src/viz/three/model';
import { Rig } from '../src/viz/three/rig';
import { middle } from '../src/viz/three/stage';

const cell = (path: string[], kind: Cell['kind'] = 'dir'): Cell => ({ path, name: path.at(-1) ?? '', kind, cat: 'other', size: 1, files: 1, attrs: 0, depth: 1, open: false, count: 0, span: 1, modified: 0, share: 1 });

describe('clicks on a map', () => {
  const log: string[] = [];
  const a: MapActions = {
    onPick: (p) => log.push(`pick ${p?.join('/') ?? '-'}`), onSelect: (p, m) => log.push(`select ${p?.join('/')} ${m}`),
    onNavigate: (p) => log.push(`open ${p.join('/')}`), onPreview: (p) => log.push(`preview ${p.join('/')}`),
  };
  let under: Cell | null = null;
  const Map = () => { const c = useClicks(a, []); return <canvas data-testid="m" onClick={(e) => c(e, () => under)} />; };
  const click = (el: Element, detail: number, o = {}) => fireEvent.click(el, { detail, ...o });
  beforeEach(() => { log.length = 0; });
  it('acts on the first click at once and opens what that click hit', () => {
    const el = render(<Map />).getByTestId('m');
    under = cell(['a']);
    click(el, 1);
    expect(log).toEqual(['pick a']);
    // The camera already moved: something else is under the pointer now.
    under = cell(['b']);
    click(el, 2);
    expect(log.slice(1)).toEqual(['open a']);
    click(el, 3);
    expect(log).toHaveLength(2);
  });
  it('previews files, drills into summed-up items, and ignores those of the open folder', () => {
    const el = render(<Map />).getAllByTestId('m').at(-1)!;
    under = cell(['f'], 'file');
    click(el, 1); click(el, 2);
    expect(log).toEqual(['pick f', 'select f false', 'preview f']);
    log.length = 0;
    under = cell(['x'], 'rest');
    click(el, 1); click(el, 2);
    expect(log).toEqual(['pick x', 'open x']);
    log.length = 0;
    under = cell([], 'rest');
    click(el, 1); click(el, 2);
    expect(log).toEqual([]);
  });
  it('clears on empty space and collects with Ctrl', () => {
    const el = render(<Map />).getAllByTestId('m').at(-1)!;
    under = null;
    click(el, 1);
    under = cell(['c']);
    click(el, 1, { ctrlKey: true });
    expect(log).toEqual(['pick -', 'select c true']);
  });
});

const snap = (id: number, lineage: string, label: string, mount: string, root = mount) => ({ id, lineage, root, status: 'complete', volume: { id: `v-${lineage}`, label, mount } }) as unknown as Snapshot;

describe('selection state', () => {
  const has: Record<number, string[]> = { 1: ['a', 'a/x', 'a/y'], 2: ['a', 'a/x'], 3: ['a', 'z'] };
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => {
      const { cmd, args } = JSON.parse(o.body);
      expect(cmd).toBe('exists');
      return { ok: true, json: async () => args.paths.map((p: string[]) => has[args.snapshot].includes(p.join('/'))) };
    }));
    useStore.setState({ snapshots: [snap(1, 'c', 'Windows', 'C:\\'), snap(2, 'c', 'Windows', 'C:\\'), snap(3, 'f', 'Stick', 'F:\\')], current: 1, path: [], back: [], forward: [], selected: null, marked: [], trips: {}, cats: [] });
  });
  const s = () => useStore.getState();
  it('selects and lets go without moving the open folder', () => {
    pick(['a']);
    expect([s().selected, s().path]).toEqual([['a'], []]);
    pick(['a']);
    expect([s().selected, s().marked, s().path]).toEqual([null, [], []]);
    pick(['a']); pick(['b']);
    expect(s().selected).toEqual(['b']);
  });
  it('knows whether the user goes in or comes back', () => {
    navigate(['a', 'x']);
    expect([s().moved, s().selected]).toEqual(['in', null]);
    goBack();
    expect([s().moved, s().path]).toEqual(['back', []]);
  });
  it('keeps what exists in another scan of the same place', async () => {
    navigate(['a']); select(['a', 'x']);
    await act(() => selectSnapshot(2));
    expect([s().current, s().path, s().selected]).toEqual([2, ['a'], ['a', 'x']]);
    select(['a', 'y']);
    await act(() => selectSnapshot(1));
    expect(s().selected).toEqual(['a', 'y']);
    await act(() => selectSnapshot(2));
    expect(s().selected).toBeNull();
  });
  it('never carries a selection to another drive, even when the path exists there', async () => {
    navigate(['a']); select(['a', 'x']);
    await act(() => selectSnapshot(3));
    expect([s().path, s().selected, s().marked, s().back]).toEqual([[], null, [], []]);
    navigate(['z']);
    await act(() => selectSnapshot(1));
    expect([s().path, s().selected]).toEqual([['a'], null]);
    await act(() => selectSnapshot(3));
    expect(s().path).toEqual(['z']);
  });
  it('follows only the last of several quick changes', async () => {
    navigate(['a']);
    await act(async () => { await Promise.all([selectSnapshot(2), selectSnapshot(3)]); });
    expect(s().current).toBe(3);
  });
});

describe('names', () => {
  it('drops what siblings share and keeps what tells them apart', () => {
    const n = shortNames(['www.site.company - Dune 2 (2024).mkv', 'www.site.company - Kalki.mkv', 'trip.mp4', 'a rather long single name.txt']);
    expect(n).toEqual(['…Dune 2 (2024).mkv', '…Kalki.mkv', 'trip.mp4', 'a rather long single name.txt']);
    expect(middle('Interstellar (2014).mkv', 14)).toMatch(/^Inter.*…\)?\.mkv$|^Interst.*…/);
    expect(middle('short', 14)).toBe('short');
  });
  it('names scans by drive', () => {
    expect(scanName(snap(1, 'c', 'Windows', 'C:\\'))).toBe('Windows (C:)');
    expect(scanName(snap(1, 'c', 'Windows', 'C:\\', 'C:\\Users\\me\\Films'))).toBe('Films on Windows (C:)');
    expect([isWhole(snap(1, 'c', 'W', 'C:\\')), isWhole(snap(1, 'c', 'W', 'C:\\', 'C:\\a'))]).toEqual([true, false]);
  });
  it('recognises pasted paths', () => {
    expect(['C:\\Users\\a', '"C:\\a b"', '/home/me', '\\\\nas\\x', 'd:/x'].every(isPath)).toBe(true);
    expect(['report', 'a:b', 'c', ''].some(isPath)).toBe(false);
  });
});

describe('age chart columns', () => {
  it('covers the period with whole months, quarters, years or half decades', () => {
    const m = (y: number, k = 0) => (y - 1970) * 12 + k;
    expect(columns(m(2026), m(2026, 11)).map((c) => c.label)[1]).toBe('Feb');
    expect(columns(m(2024), m(2026, 11))).toHaveLength(12);
    const y = columns(m(2010, 5), m(2026, 3));
    expect([y[0].label, y[0].from, y.at(-1)!.to]).toEqual(['2010', m(2010), m(2026, 11)]);
    expect(columns(m(1995), m(2026)).every((c) => c.to - c.from === 59)).toBe(true);
  });
});

describe('sunburst slices and camera limits', () => {
  it('sums slices too thin to see, without losing a byte', () => {
    const kids = [1000, 900, ...Array(300).fill(1)].map((n, i) => ({ name: `f${i}`, isDir: false, logical: n, allocated: n, files: 1, cat: 'videos' as const, attrs: 0, modified: 1 }));
    const { arcs } = buildArcs({ name: 'r', isDir: true, logical: 2200, allocated: 2200, files: 302, cat: 'videos', attrs: 0, modified: 1, children: kids }, [], 'allocated');
    expect(arcs).toHaveLength(3);
    expect([arcs[2].cell.kind, arcs[2].cell.count, arcs[2].cell.size]).toEqual(['rest', 300, 300]);
    expect(arcs[2].a1).toBeCloseTo(Math.PI * 2, 9);
  });
  it('cannot lose the scene: panning ends at its edge, zooming out returns to the middle', () => {
    const r = new Rig({ x: 0, y: 0, z: 0, theta: 0.5, phi: 1, d: 300 });
    [r.minD, r.maxD, r.bound] = [10, 450, { x: 0, y: 0, z: 0, r: 100 }];
    for (let i = 0; i < 50; i++) r.pan(0.4, 0.1);
    expect(Math.hypot(r.goal.x, r.goal.y, r.goal.z)).toBeLessThanOrEqual(100.001);
    for (let i = 0; i < 20; i++) r.zoom(1.3, 0.4, 0.2);
    expect([r.goal.d, Math.hypot(r.goal.x, r.goal.y, r.goal.z) < 1e-6]).toEqual([450, true]);
    for (let i = 0; i < 60; i++) r.zoom(0.5);
    expect(r.goal.d).toBe(10);
  });
});
