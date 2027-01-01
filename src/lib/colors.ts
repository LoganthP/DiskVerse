import type { Category } from './types';

/** Engine order: index into every `cats` array. */
export const CATS: Category[] = [
  'documents', 'images', 'videos', 'audio', 'archives', 'applications', 'development', 'system', 'other',
];
/** Display order. Neighbours in this order pass the colour-vision checks in both themes. */
export const LEGEND: Category[] = [
  'documents', 'archives', 'images', 'applications', 'videos', 'development', 'audio', 'system', 'other',
];
export const LABEL: Record<Category, string> = {
  documents: 'Documents', images: 'Images', videos: 'Videos', audio: 'Audio', archives: 'Archives',
  applications: 'Applications', development: 'Development', system: 'System', other: 'Other',
};
const DARK: Record<Category, string> = {
  documents: '#338ced', archives: '#e76624', images: '#00a888', applications: '#d28e05', videos: '#e24d8b',
  development: '#0aac23', audio: '#9887ef', system: '#6b7d92', other: '#4d5b6b',
};
const LIGHT: Record<Category, string> = {
  documents: '#257de0', archives: '#f47230', images: '#00b894', applications: '#f2a600', videos: '#ee7fac',
  development: '#008a17', audio: '#6a4ce2', system: '#8493a5', other: '#b4bfca',
};
export type Theme = 'dark' | 'light';
export const palette = (t: Theme) => (t === 'dark' ? DARK : LIGHT);

const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Black or white, whichever contrasts more with the fill. */
export const inkOn = (hex: string) => (luminance(hex) > 0.18 ? '#08111a' : '#ffffff');

export function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** One hue from quiet to strong, for amounts. Never used for kinds. */
const RAMP: Record<Theme, [string, string, string]> = { dark: ['#22303d', '#9a5a33', '#ffb27a'], light: ['#dfe7ee', '#e59a63', '#a33f05'] };
export function rampColor(t: number, theme: Theme): string {
  const [a, b, c] = RAMP[theme];
  return t < 0.5 ? mix(a, b, t * 2) : mix(b, c, t * 2 - 1);
}
