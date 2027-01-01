import { files, folders, random, squarify, total } from '../lib/data';

export type V3 = [number, number, number];
export interface Shape {
  /** Centre, size and turn around the vertical axis of every file. */
  at: Float32Array; size: Float32Array; turn: Float32Array;
  /** Where each folder is and how large, for labels and for the camera. */
  folders: { at: V3; r: number }[];
}
const shape = (): Shape => ({ at: new Float32Array(files.length * 3), size: new Float32Array(files.length * 3), turn: new Float32Array(files.length), folders: [] });
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Bits of a number in reverse: spreads points evenly however many there are. */
const halves = (i: number) => { let [v, f] = [0, 0.5]; for (; i; i >>= 1, f /= 2) if (i & 1) v += f; return v; };

/** Folders as clusters around a shared centre, files as spheres whose volume is their size. */
export function galaxy(): Shape {
  const s = shape();
  const radius = folders.map((f) => Math.cbrt(f.gb) * 0.27);
  const at = folders.map((_, i): V3 => {
    const y = 1 - ((i * 4) % folders.length + 0.5) * (2 / folders.length);
    const q = Math.sqrt(1 - y * y);
    return [Math.cos(i * GOLDEN * 1.7) * q * 2.3, y * 1.85, Math.sin(i * GOLDEN * 1.7) * q * 2.3];
  });
  // Push clusters apart until none touch, and keep them on a loose sphere.
  for (let n = 0; n < 240; n++) {
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const d = at[i].map((v, k) => at[j][k] - v) as V3;
        const l = Math.hypot(...d) || 0.01;
        const gap = radius[i] + radius[j] + 0.16 - l;
        if (gap > 0) for (let k = 0; k < 3; k++) { at[i][k] -= (d[k] / l) * gap * 0.5; at[j][k] += (d[k] / l) * gap * 0.5; }
      }
      const l = Math.hypot(...at[i]);
      const want = 2.75 - radius[i] * 0.45;
      for (let k = 0; k < 3; k++) at[i][k] *= 1 + ((want / l) - 1) * 0.1;
    }
  }
  folders.forEach((f, n) => {
    const r = random(n + 5);
    f.files.forEach((id, i) => {
      const d = Math.cbrt(files[id].gb) * 0.2;
      // Large files in the middle, small ones around them.
      const out = Math.cbrt((i + 0.35) / f.files.length) * (radius[n] - d * 0.4);
      const y = 1 - 2 * halves(i + 1);
      const q = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * GOLDEN + r() * 0.3;
      s.at.set([at[n][0] + Math.cos(a) * q * out, at[n][1] + y * out, at[n][2] + Math.sin(a) * q * out], id * 3);
      s.size.set([d, d, d], id * 3);
    });
    s.folders.push({ at: at[n], r: radius[n] });
  });
  return s;
}

export const RING = { inner: 1.05, folder: 1.62, from: 1.72, to: 2.9 };
export interface Arc { from: number; to: number }
/** Folder shares as angles. */
export function arcs(): Arc[] {
  let a = -Math.PI / 2;
  return folders.map((f) => { const from = a; a += (f.gb / total) * Math.PI * 2; return { from, to: a }; });
}

/** Files as bars on a ring: the angle is the share, the height makes large files stand out. */
export function sunburst(): Shape {
  const s = shape();
  const ring = arcs();
  folders.forEach((f, n) => {
    const pad = 0.012;
    let a = ring[n].from + pad;
    const span = ring[n].to - ring[n].from - pad * 2;
    const mid = (RING.from + RING.to) / 2;
    f.files.forEach((id) => {
      const w = (files[id].gb / f.gb) * span;
      const c = a + w / 2;
      const len = RING.to - RING.from - 0.55 + Math.min(0.55, Math.sqrt(files[id].gb) * 0.2);
      const rad = RING.from + len / 2;
      const h = 0.05 + Math.sqrt(files[id].gb) * 0.19;
      s.at.set([Math.cos(c) * rad, h / 2, Math.sin(c) * rad], id * 3);
      s.size.set([len, h, Math.max(0.002, w * mid * 0.9)], id * 3);
      s.turn[id] = -c;
      a += w;
    });
    const c = (ring[n].from + ring[n].to) / 2;
    s.folders.push({ at: [Math.cos(c) * 2.35, 0.3, Math.sin(c) * 2.35], r: 0.75 + (ring[n].to - ring[n].from) * 0.5 });
  });
  return s;
}

export const MAP = { w: 7.4, h: 4.5 };
/** Files as tiles: the area is the size. */
export function treemap(): Shape {
  const s = shape();
  const boxes = squarify(folders.map((f) => f.gb), { x: -MAP.w / 2, y: -MAP.h / 2, w: MAP.w, h: MAP.h });
  folders.forEach((f, n) => {
    const b = boxes[n];
    const pad = 0.045;
    const inner = squarify(f.files.map((i) => files[i].gb), { x: b.x + pad, y: b.y + pad, w: b.w - pad * 2, h: b.h - pad * 2 });
    f.files.forEach((id, i) => {
      const t = inner[i];
      const g = Math.min(0.022, t.w * 0.12, t.h * 0.12);
      const h = 0.05 + Math.sqrt(files[id].gb) * 0.07;
      s.at.set([t.x + t.w / 2, h / 2, t.y + t.h / 2], id * 3);
      s.size.set([t.w - g, h, t.h - g], id * 3);
    });
    s.folders.push({ at: [b.x + b.w / 2, 0.1, b.y + b.h / 2], r: Math.max(0.55, Math.hypot(b.w, b.h) * 0.55) });
  });
  return s;
}
