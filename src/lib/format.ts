import type { Metric, Path } from './types';

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];
let step = 1024;
export const setUnits = (u: 'binary' | 'decimal') => {
  step = u === 'decimal' ? 1000 : 1024;
};
export const unitStep = () => step;

/** Same rules as `util::bytes` in the engine, so both sides print identical numbers. */
export function bytes(n: number): string {
  const sign = n < 0 ? '−' : '';
  let v = Math.abs(n);
  let i = 0;
  while (v >= step && i < UNITS.length - 1) {
    v /= step;
    i++;
  }
  if (i === 0) return `${sign}${v} ${v === 1 ? 'byte' : 'bytes'}`;
  return `${sign}${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${UNITS[i]}`;
}
export const delta = (n: number) => (n > 0 ? `+${bytes(n)}` : bytes(n));
export const count = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export function percent(part: number, whole: number): string {
  if (!whole) return '0%';
  const p = (part / whole) * 100;
  return p > 0 && p < 0.1 ? '<0.1%' : `${p.toFixed(p >= 10 ? 0 : 1)}%`;
}

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const date = (ms: number) => (ms ? DATE.format(ms) : 'Unknown');
export const dateTime = (ms: number) => (ms ? FULL.format(ms) : 'Unknown');

/** No filesystem in use predates 1990, and no file comes from the future: such dates are placeholders. */
export const datable = (ms: number, now = Date.now()) => ms >= 631_152_000_000 && ms <= now + 86_400_000;
export const fileDate = (ms: number) => (datable(ms) ? DATE.format(ms) : 'No valid date');
export const fileDateTime = (ms: number) => (datable(ms) ? FULL.format(ms) : 'No valid date');

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : date(ms);
}

export function duration(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${Math.round(s % 60)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const key = (p: Path) => p.join('/');
/** Every item once; what lies inside another item of the list is part of that one. */
export function outermost<T extends { path: Path }>(items: T[]): T[] {
  const all = new Set(items.map((i) => key(i.path)));
  return items.filter((i) => !i.path.some((_, n) => n > 0 && all.has(key(i.path.slice(0, n)))));
}
/** "3 files", "a folder", "2 folders and 1 file" */
export function itemsText(files: number, folders: number): string {
  if (!folders) return plural(files, 'file');
  return files ? `${plural(folders, 'folder')} and ${plural(files, 'file')}` : plural(folders, 'folder');
}
export const parent = (p: Path) => p.slice(0, -1);
export const extension = (name: string) => {
  const i = name.lastIndexOf('.');
  return i > 0 && i + 1 < name.length ? name.slice(i + 1).toLowerCase() : '';
};
export const sizeOf = (x: { logical: number; allocated: number }, m: Metric) => (m === 'logical' ? x.logical : x.allocated);

/** Last part of a root path; drives keep their full name. */
export function rootName(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : root;
}

/** What a scan covers, in words: "Windows (C:)" for a drive, "Films on Windows (C:)" for a folder. */
export function scanName(s: { root: string; volume: { label: string; mount: string } | null }): string {
  const letter = (p: string) => p.replace(/[\\/]+$/, '') || p;
  if (!s.volume) return rootName(s.root);
  const drive = letter(s.volume.mount) === s.volume.label || s.volume.mount === '/' ? s.volume.label : `${s.volume.label} (${letter(s.volume.mount)})`;
  return letter(s.root) === letter(s.volume.mount) ? drive : `${rootName(s.root)} on ${drive}`;
}
export const isWhole = (s: { root: string; volume: { mount: string } | null }) => !!s.volume && s.root.replace(/[\\/]+$/, '') === s.volume.mount.replace(/[\\/]+$/, '');
