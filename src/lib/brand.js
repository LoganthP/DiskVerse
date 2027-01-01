/** Geometry of the DiskVerse mark: a block of storage, divided like a treemap, inside an orbit
 *  whose arcs are proportional shares. Shared by the interface, the splash and the icon script. */
export const ARCS = [
  { share: 0.38, color: '#338ced' },
  { share: 0.27, color: '#00a888' },
  { share: 0.2, color: '#e24d8b' },
  { share: 0.15, color: '#e76624' },
];
const at = (r, a) => [50 + r * Math.sin(a), 50 - r * Math.cos(a)].map((n) => n.toFixed(2)).join(' ');
export function arcPaths(r = 38, gap = 0.19) {
  let a = -0.5;
  return ARCS.map(({ share, color }) => {
    const from = a + gap / 2;
    a += share * Math.PI * 2;
    const to = a - gap / 2;
    return { color, d: `M${at(r, from)} A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(r, to)}` };
  });
}
export const CELLS = [
  { x: 32, y: 32, w: 21, h: 36 },
  { x: 56, y: 32, w: 12, h: 21 },
  { x: 56, y: 56, w: 12, h: 12 },
];
