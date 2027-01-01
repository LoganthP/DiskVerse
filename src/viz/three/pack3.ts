/** Spheres inside a sphere. The same sizes always give the same arrangement. */
export interface Ball { x: number; y: number; z: number; r: number }

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
function directions(n: number, turn: number): [number, number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const s = Math.sqrt(1 - y * y);
    const a = GOLDEN * i + turn;
    return [Math.cos(a) * s, y, Math.sin(a) * s];
  });
}

/**
 * Packs spheres whose volumes are proportional to `sizes` (largest first) into the unit sphere
 * without overlaps: each one slides out from the centre until it is free, in whichever of a
 * fixed set of directions gets it closest.
 */
export function packSpheres(sizes: number[]): Ball[] {
  if (!sizes.length) return [];
  const max = Math.max(...sizes);
  const out: Ball[] = [];
  sizes.forEach((size, i) => {
    const r = Math.cbrt(Math.max(size, max * 1e-9) / max);
    if (!i) {
      out.push({ x: 0, y: 0, z: 0, r });
      return;
    }
    let best = Infinity;
    let at: [number, number, number] = [0, 1, 0];
    for (const d of directions(i < 40 ? 46 : 30, i * 2.4)) {
      const spans: [number, number][] = [];
      for (const b of out) {
        const need = r + b.r * 1.015 + 0.006;
        const along = d[0] * b.x + d[1] * b.y + d[2] * b.z;
        const disc = along * along - (b.x * b.x + b.y * b.y + b.z * b.z - need * need);
        if (disc <= 0) continue;
        const h = Math.sqrt(disc);
        if (along + h > 0) spans.push([along - h, along + h]);
      }
      spans.sort((a, b) => a[0] - b[0]);
      let t = 0;
      for (const [from, to] of spans) {
        if (from > t) break;
        if (to > t) t = to;
        if (t >= best) break;
      }
      if (t < best) {
        best = t;
        at = d;
      }
    }
    out.push({ x: at[0] * best, y: at[1] * best, z: at[2] * best, r });
  });
  // Enclosing sphere: walk the centre towards the farthest member in shrinking steps.
  let [cx, cy, cz] = [0, 0, 0];
  const far = () => out.reduce((m, b) => { const l = Math.hypot(b.x - cx, b.y - cy, b.z - cz) + b.r; return l > m.l ? { l, b } : m; }, { l: 0, b: out[0] });
  for (let k = 0; k < 90; k++) {
    const { b } = far();
    const f = 0.5 / (k + 2);
    cx += (b.x - cx) * f;
    cy += (b.y - cy) * f;
    cz += (b.z - cz) * f;
  }
  const s = 0.93 / far().l;
  return out.map((b) => ({ x: (b.x - cx) * s, y: (b.y - cy) * s, z: (b.z - cz) * s, r: b.r * s }));
}
