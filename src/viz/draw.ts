import { inkOn, mix, palette, rampColor, type Theme } from '../lib/colors';
import { bytes, datable } from '../lib/format';
import type { Tint } from '../lib/store';
import { ATTR } from '../lib/types';
import { HEADER, type ArcCell, type Cell, type DotCell, type RectCell } from './layout';

export interface Camera { k: number; x: number; y: number }
export const identity: Camera = { k: 1, x: 0, y: 0 };
type Ctx = CanvasRenderingContext2D;

const SURFACE = { dark: '#101a24', light: '#f6f9fb' };
const INK = { dark: '#eaf1f6', light: '#12202c' };
const FONT = "'Geist Variable','Segoe UI',system-ui,sans-serif";
const UNKNOWN = ATTR.unread | ATTR.excluded | ATTR.otherVolume;

const widths = new Map<string, number>();
function clip(ctx: Ctx, text: string, max: number): string {
  let w = widths.get(ctx.font + text);
  if (w === undefined) {
    w = ctx.measureText(text).width;
    if (widths.size > 20000) widths.clear();
    widths.set(ctx.font + text, w);
  }
  if (w <= max) return text;
  const n = Math.floor((text.length * (max - 8)) / w);
  return n < 2 ? '' : `${text.slice(0, n).trimEnd()}…`;
}

let hatch: { theme: Theme; pattern: CanvasPattern } | null = null;
function hatched(ctx: Ctx, theme: Theme): CanvasPattern | string {
  if (hatch?.theme === theme) return hatch.pattern;
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const x = c.getContext('2d');
  if (!x) return SURFACE[theme];
  x.fillStyle = mix(SURFACE[theme], INK[theme], 0.07);
  x.fillRect(0, 0, 8, 8);
  x.strokeStyle = mix(SURFACE[theme], INK[theme], 0.3);
  x.beginPath();
  for (const o of [-8, 0, 8]) {
    x.moveTo(o, 8);
    x.lineTo(o + 8, 0);
  }
  x.stroke();
  const pattern = ctx.createPattern(c, 'repeat');
  if (!pattern) return SURFACE[theme];
  hatch = { theme, pattern };
  return pattern;
}

/** Fill of a cell. Closed folders are quieter than files, so depth reads at a glance. */
const YEARS = 4 * 365 * 86_400_000;
function fill(ctx: Ctx, c: Cell, theme: Theme, tint: Tint = 'kind'): { style: string | CanvasPattern; solid: string } {
  const base = SURFACE[theme];
  const color = palette(theme)[c.cat];
  if (c.attrs & UNKNOWN) return { style: hatched(ctx, theme), solid: base };
  if (c.kind === 'rest') {
    const s = mix(base, INK[theme], 0.12);
    return { style: s, solid: s };
  }
  if (tint !== 'kind') {
    // A placeholder date says nothing about age, so it gets the "unknown" pattern.
    if (tint === 'age' && !c.open && !datable(c.modified)) return { style: hatched(ctx, theme), solid: base };
    const s = c.open ? mix(base, INK[theme], 0.07) : rampColor(tint === 'heat' ? Math.sqrt(c.share) : Math.min(1, Math.max(0, Date.now() - c.modified) / YEARS), theme);
    return { style: s, solid: s };
  }
  if (c.open) {
    const s = mix(base, color, theme === 'dark' ? 0.2 : 0.16);
    return { style: s, solid: s };
  }
  const s = c.kind === 'dir' ? mix(base, color, 0.62) : mix(color, base, Math.min(0.2, c.depth * 0.035));
  return { style: s, solid: s };
}

export function drawTreemap(ctx: Ctx, cells: RectCell[], cam: Camera, w: number, h: number, theme: Theme, tint: Tint = 'kind') {
  ctx.textBaseline = 'middle';
  for (const c of cells) {
    const [x, y] = [c.x0 * cam.k + cam.x, c.y0 * cam.k + cam.y];
    const [cw, ch] = [(c.x1 - c.x0) * cam.k, (c.y1 - c.y0) * cam.k];
    if (x > w || y > h || x + cw < 0 || y + ch < 0) continue;
    const f = fill(ctx, c, theme, tint);
    ctx.fillStyle = f.style;
    const r = Math.min(c.depth === 1 ? 6 : 3, cw / 4, ch / 4);
    if (r > 0.8) {
      ctx.beginPath();
      ctx.roundRect(x, y, cw, ch, r);
      ctx.fill();
    } else ctx.fillRect(x, y, cw, ch);

    const top = c.depth === 1;
    if (c.open) {
      if (!c.header || cw < 40) continue;
      ctx.font = `${top ? 600 : 500} ${top ? 12 : 11}px ${FONT}`;
      ctx.fillStyle = INK[theme];
      const size = cw > 130 ? bytes(c.size) : '';
      const sw = size ? ctx.measureText(size).width + 10 : 0;
      // The header strip scales with the camera, its text does not.
      const mid = y + Math.min(HEADER * cam.k, ch) / 2 + 0.5;
      ctx.fillText(clip(ctx, c.name, cw - 12 - sw), x + 6, mid);
      if (size) {
        ctx.globalAlpha = 0.7;
        ctx.fillText(size, x + cw - sw + 4, mid);
        ctx.globalAlpha = 1;
      }
      continue;
    }
    if (cw < 40 || ch < 16) continue;
    // Bigger areas get bigger names; long names use a second line when there is room.
    const px = Math.round(Math.min(17, Math.max(11, Math.min(cw / 11, ch / 5))));
    ctx.fillStyle = f.style instanceof CanvasPattern || c.kind === 'rest' ? INK[theme] : inkOn(f.solid);
    ctx.font = `${c.kind === 'dir' ? 600 : 500} ${px}px ${FONT}`;
    const room = cw - 12;
    const lines = [c.name];
    if (ch > px * 4.2 && ctx.measureText(c.name).width > room) {
      let n = Math.floor((c.name.length * room) / ctx.measureText(c.name).width);
      const gap = c.name.slice(0, n + 1).search(/[\s_.-][^\s_.-]*$/);
      if (gap > n * 0.5) n = gap + 1;
      lines.splice(0, 1, c.name.slice(0, n), c.name.slice(n).trimStart());
    }
    const step = px * 1.25;
    let ly = y + (ch < step + 8 ? ch / 2 : 5 + step / 2);
    for (const l of lines) {
      ctx.fillText(clip(ctx, l, room), x + 6, ly);
      ly += step;
    }
    if (ly + 6 < y + ch) {
      ctx.globalAlpha = 0.85;
      ctx.font = `400 ${Math.max(11, px - 2)}px ${FONT}`;
      const note = c.attrs & ATTR.unread ? 'Could not be read' : c.attrs & ATTR.excluded ? 'Excluded' : bytes(c.size);
      ctx.fillText(clip(ctx, note, room), x + 6, ly);
      ctx.globalAlpha = 1;
    }
  }
}

function arc(ctx: Ctx, cx: number, cy: number, c: { a0: number; a1: number; r0: number; r1: number }) {
  const q = Math.PI / 2;
  const pad = Math.min(0.006, (c.a1 - c.a0) / 6);
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0, c.r1), c.a0 + pad - q, c.a1 - pad - q);
  ctx.arc(cx, cy, Math.max(0, c.r0), c.a1 - pad - q, c.a0 + pad - q, true);
  ctx.closePath();
}

export function drawSunburst(ctx: Ctx, cells: ArcCell[], w: number, h: number, theme: Theme, lit: Set<string> | null, alpha?: Map<string, number>) {
  const [cx, cy] = [w / 2, h / 2];
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (const c of cells) {
    const f = fill(ctx, { ...c, open: false }, theme);
    const k = c.path.join('/') + c.kind;
    ctx.globalAlpha = (alpha?.get(k) ?? 1) * (lit && !lit.has(k) ? 0.32 : 1);
    ctx.fillStyle = f.style;
    arc(ctx, cx, cy, c);
    ctx.fill();
    const mid = (c.r0 + c.r1) / 2;
    const len = (c.a1 - c.a0) * mid;
    const ring = c.r1 - c.r0;
    if (c.depth <= 3 && len > 15 && ring > 38 && !alpha) {
      // Radial labels stay upright on both halves.
      const a = (c.a0 + c.a1) / 2;
      ctx.save();
      ctx.translate(cx + Math.sin(a) * mid, cy - Math.cos(a) * mid);
      ctx.rotate(a > Math.PI ? a + Math.PI / 2 : a - Math.PI / 2);
      ctx.font = `500 11px ${FONT}`;
      ctx.fillStyle = c.kind === 'rest' || c.attrs & UNKNOWN ? INK[theme] : inkOn(f.solid);
      ctx.fillText(clip(ctx, c.name, ring - 8), 0, 0);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
}

export function drawGalaxy(ctx: Ctx, cells: DotCell[], cam: Camera, w: number, h: number, theme: Theme) {
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const colors = palette(theme);
  const labels: DotCell[] = [];
  for (const c of cells) {
    const [x, y, r] = [c.x * cam.k + cam.x, c.y * cam.k + cam.y, c.r * cam.k];
    if (x + r < 0 || y + r < 0 || x - r > w || y - r > h || r < 0.35) continue;
    const color = colors[c.cat];
    if (c.kind === 'dir') {
      // A folder is a cluster: a soft field that holds its members.
      const g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
      g.addColorStop(0, `${color}${theme === 'dark' ? '2e' : '30'}`);
      g.addColorStop(0.8, `${color}14`);
      g.addColorStop(1, `${color}${c.depth === 1 ? '3c' : '20'}`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.fill();
      if (!c.open && r > 1.5) {
        ctx.fillStyle = `${color}b0`;
        ctx.beginPath();
        ctx.arc(x, y, r * 0.62, 0, 7);
        ctx.fill();
      }
      if (c.depth === 1 ? r > 26 : c.depth === 2 && r > 46) labels.push(c);
    } else {
      ctx.fillStyle = c.kind === 'rest' ? `${colors.other}80` : color;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.6, r * 0.88), 0, 7);
      ctx.fill();
      if (c.kind === 'file' && r > 26) {
        ctx.font = `500 11px ${FONT}`;
        ctx.fillStyle = inkOn(color);
        ctx.fillText(clip(ctx, c.name, r * 1.6), x, y);
      }
    }
  }
  for (const c of labels) {
    const [x, y, r] = [c.x * cam.k + cam.x, c.y * cam.k + cam.y, c.r * cam.k];
    ctx.font = `600 ${c.depth === 1 ? 13 : 11}px ${FONT}`;
    const t = clip(ctx, c.name, r * (c.depth === 1 ? 1.7 : 1.1));
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `${SURFACE[theme]}d0`;
    const ly = y - r + (c.depth === 1 ? 16 : 11);
    ctx.strokeText(t, x, ly);
    ctx.fillStyle = INK[theme];
    ctx.fillText(t, x, ly);
  }
  ctx.textAlign = 'left';
}

/** Outlines on a second canvas, so hovering never repaints thousands of cells. */
export function outline(ctx: Ctx, c: RectCell | ArcCell | DotCell, cam: Camera, w: number, h: number, theme: Theme, strong: boolean) {
  ctx.beginPath();
  if ('x0' in c) {
    ctx.roundRect(c.x0 * cam.k + cam.x + 1, c.y0 * cam.k + cam.y + 1, Math.max(1, (c.x1 - c.x0) * cam.k - 2), Math.max(1, (c.y1 - c.y0) * cam.k - 2), 4);
  } else if ('a0' in c) arc(ctx, w / 2, h / 2, c);
  else ctx.arc(c.x * cam.k + cam.x, c.y * cam.k + cam.y, c.r * cam.k + 1, 0, 7);
  if (strong) {
    ctx.strokeStyle = SURFACE[theme];
    ctx.lineWidth = 5;
    ctx.stroke();
  }
  ctx.strokeStyle = INK[theme];
  ctx.lineWidth = strong ? 2.5 : 1.5;
  ctx.stroke();
}
