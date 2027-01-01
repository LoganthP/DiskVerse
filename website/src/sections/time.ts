import { size, squarify } from '../lib/data';
import { $ } from '../lib/dom';
import { countTo } from '../lib/motion';

const DATES = ['Sep 1', 'Oct 1', 'Nov 1', 'Dec 1', 'Jan 1'];
const SIZES: Record<string, number[]> = {
  Videos: [86, 94, 101, 117, 128], Games: [92, 92, 81, 74, 74], Pictures: [47, 48, 50, 51, 52], Projects: [21, 24, 31, 36, 38], Backups: [34, 34, 34, 34, 34],
  Downloads: [41, 47, 19, 22, 26], 'Virtual machines': [0, 12, 24, 24, 24], Music: [22, 22, 22, 22, 22], Documents: [8, 8, 8, 9, 9], Mail: [4, 4, 5, 5, 5],
};
const NEW: [from: number, name: string, gb: number][] = [[1, 'Ubuntu.vhdx', 12], [2, 'Windows test.vhdx', 12], [2, 'model weights.bin', 6.1], [3, 'Hampi weekend.mp4', 9.4], [4, 'Convocation.mp4', 7.8]];
const GONE: [from: number, name: string, gb: number][] = [[2, 'course material.zip', 14.2], [2, 'installer.zip', 9.8], [2, 'old game.pak', 11], [3, 'level 4.pak', 7]];
// Blue green for smaller, orange for larger, a quiet blue when nothing happened.
const blend = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;
const MID = [53, 67, 110];
const tint = (now: number, then: number) => { const d = then ? (now - then) / then : 1; return blend(MID, d > 0 ? [176, 84, 20] : [20, 112, 128], Math.min(1, Math.abs(d) * 1.5 + (Math.abs(d) > 0.01 ? 0.25 : 0))); };

export function time() {
  const tiles = $('#tiles');
  const names = Object.keys(SIZES);
  const els = names.map(() => tiles.appendChild(document.createElement('div')));
  $('#ticks').innerHTML = DATES.map((d) => `<span>${d}</span>`).join('');
  const list = (el: HTMLElement, rows: [number, string, number][], sign: string, none: string) => {
    el.innerHTML = rows.length ? rows.slice(-3).reverse().map(([, n, gb]) => `<li><span>${n}</span><span>${sign}${size(gb)}</span></li>`).join('') : `<li><span>${none}</span></li>`;
  };
  const input = $<HTMLInputElement>('#when');
  const show = () => {
    const at = Number(input.value);
    const now = names.map((n) => SIZES[n][at]);
    const { clientWidth: w, clientHeight: h } = tiles;
    squarify(now, { x: 0, y: 0, w, h }).forEach((b, i) => {
      const e = els[i];
      const then = SIZES[names[i]][0];
      Object.assign(e.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, backgroundColor: tint(now[i], then), visibility: b.w * b.h < 1 ? 'hidden' : '' });
      const d = now[i] - then;
      e.innerHTML = b.w > 62 && b.h > 36 ? `<b>${names[i]}</b>${b.h > 58 ? `<span>${size(now[i])}${d ? `, ${d > 0 ? '+' : '−'}${Math.abs(d)}` : ''}</span>` : ''}` : '';
      e.title = `${names[i]}: ${size(now[i])}, ${d ? `${d > 0 ? '+' : '−'}${Math.abs(d)} GB since ${DATES[0]}` : 'unchanged'}`;
    });
    const sum = now.reduce((a, b) => a + b, 0);
    const d = sum - names.reduce((a, n) => a + SIZES[n][0], 0);
    countTo($('#time-total'), sum, (n) => `${n.toFixed(0)} GB`);
    $('#time-delta').textContent = at ? `used on ${DATES[at]}, ${d >= 0 ? `${d} GB more` : `${-d} GB less`} than on ${DATES[0]}` : `used on ${DATES[0]}, the first snapshot`;
    input.setAttribute('aria-valuetext', `${DATES[at]}, ${sum} GB`);
    [...$('#ticks').children].forEach((t, i) => t.classList.toggle('on', i === at));
    list($('#time-new'), NEW.filter((x) => x[0] <= at), '+', 'Nothing yet');
    list($('#time-gone'), GONE.filter((x) => x[0] <= at), '−', 'Nothing yet');
  };
  input.addEventListener('input', show);
  new ResizeObserver(show).observe(tiles);
}
