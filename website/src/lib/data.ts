/** One invented drive. Every demonstration on the page shows this same sample. */
export interface SampleFile { name: string; folder: number; gb: number; kind: Kind; days: number }
export interface SampleFolder { name: string; gb: number; color: string; files: number[] }
export type Kind = 'Video' | 'Games' | 'Pictures' | 'Development' | 'Archives' | 'Audio' | 'Disk images' | 'Documents';

export const KIND_COLOR: Record<Kind, string> = {
  Video: '#3fdcec', Games: '#8f7bff', Pictures: '#22c3a6', Development: '#5f7dff', Archives: '#ff9f55', Audio: '#c08bff', 'Disk images': '#ffc46b', Documents: '#7fb4ff',
};

const PLAN: [name: string, gb: number, kind: Kind, count: number, names: string[], ext: string, age: number][] = [
  ['Videos', 128, 'Video', 96, ['Goa trip', 'Convocation', 'Drone test', 'Lecture', 'Screen recording', 'Hampi weekend', 'Interview'], 'mp4', 900],
  ['Games', 74, 'Games', 70, ['world', 'textures', 'audio bank', 'level', 'shaders'], 'pak', 300],
  ['Pictures', 52, 'Pictures', 150, ['IMG', 'RAW', 'Panorama', 'Screenshot', 'Scan'], 'raw', 1200],
  ['Projects', 38, 'Development', 130, ['build', 'model weights', 'dataset', 'bundle', 'target'], 'bin', 200],
  ['Backups', 34, 'Archives', 34, ['Laptop backup', 'Phone backup', 'Photos 2022', 'Old laptop'], 'zip', 1100],
  ['Downloads', 26, 'Archives', 72, ['setup', 'archive', 'installer', 'course material', 'fonts'], 'zip', 500],
  ['Virtual machines', 24, 'Disk images', 9, ['Ubuntu', 'Windows test', 'Kali', 'Arch'], 'vhdx', 420],
  ['Music', 22, 'Audio', 120, ['Track', 'Concert', 'Mixtape', 'Podcast'], 'flac', 1500],
  ['Documents', 9, 'Documents', 100, ['Report', 'Thesis draft', 'Scan', 'Slides', 'Notes'], 'pdf', 800],
  ['Mail', 5, 'Documents', 24, ['Mailbox', 'Attachments', 'Archive'], 'pst', 700],
];

/** The same numbers on every visit. */
export function random(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const files: SampleFile[] = [];
export const folders: SampleFolder[] = PLAN.map(([name, gb, kind, count, names, ext, age], folder) => {
  const r = random(folder * 977 + 13);
  const raw = Array.from({ length: count }, (_, i) => (0.25 + r()) / (i + 2.5) ** 0.85);
  const all = raw.reduce((a, b) => a + b, 0);
  const first = files.length;
  raw.sort((a, b) => b - a).forEach((v, i) => {
    const n = names[i % names.length];
    files.push({ name: `${n}${i < names.length ? '' : ` ${Math.floor(i / names.length) + 1}`}.${ext}`, folder, gb: (v / all) * gb, kind, days: Math.round(r() ** 1.4 * age) + 2 });
  });
  return { name, gb, color: KIND_COLOR[kind], files: Array.from({ length: count }, (_, i) => first + i) };
});
export const total = folders.reduce((a, f) => a + f.gb, 0);

export const size = (gb: number) => (gb >= 100 ? `${gb.toFixed(0)} GB` : gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(gb * 1024))} MB`);
export const age = (days: number) => (days < 60 ? `${days} days` : days < 700 ? `${Math.round(days / 30.4)} months` : `${(days / 365).toFixed(1)} years`);

export interface Box { x: number; y: number; w: number; h: number }
/** Squarified treemap: areas stay proportional and tiles stay close to squares. */
export function squarify(values: number[], box: Box): Box[] {
  const sum = values.reduce((a, b) => a + b, 0) || 1;
  const scale = (box.w * box.h) / sum;
  const order = values.map((v, i) => [v * scale, i] as const).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]);
  const out: Box[] = values.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  let { x, y, w, h } = box;
  const worst = (row: number[], side: number) => { const s = row.reduce((a, b) => a + b, 0); return Math.max((side * side * Math.max(...row)) / (s * s), (s * s) / (side * side * Math.min(...row))); };
  for (let i = 0; i < order.length;) {
    const side = Math.min(w, h);
    const row = [order[i][0]];
    let j = i + 1;
    while (j < order.length && worst([...row, order[j][0]], side) <= worst(row, side)) row.push(order[j++][0]);
    const s = row.reduce((a, b) => a + b, 0);
    const thick = s / side;
    let at = 0;
    row.forEach((v, k) => {
      const len = v / thick;
      out[order[i + k][1]] = w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick };
      at += len;
    });
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    i = j;
  }
  return out;
}
