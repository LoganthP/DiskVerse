import { random } from '../lib/data';
import { $, $$ } from '../lib/dom';
import { calm, whenSeen } from '../lib/motion';

interface Suspect { name: string; where: string; gb: string; fails: number; why: string; seed: number; flaw?: number }
// Three are the same film. The others resemble it, each in a way that one of the checks sees.
const FILES: Suspect[] = [
  { name: 'Goa trip.mp4', where: 'Videos', gb: '4.2 GB', fails: 9, why: '', seed: 4 },
  { name: 'Goa trip (1).mp4', where: 'Downloads', gb: '4.2 GB', fails: 9, why: '', seed: 4 },
  { name: 'VID_20260214.mp4', where: 'Backups / Phone', gb: '4.2 GB', fails: 9, why: '', seed: 4 },
  { name: 'Goa trip short.mp4', where: 'Videos', gb: '1.1 GB', fails: 0, why: 'Different size', seed: 8 },
  { name: 'Concert.mp4', where: 'Videos', gb: '4.2 GB', fails: 1, why: 'Different beginning', seed: 15 },
  { name: 'Goa trip edited.mp4', where: 'Projects', gb: '4.2 GB', fails: 2, why: 'Similar, but different in the middle', seed: 4, flaw: 1 },
];
const SAYS = [
  '<strong>Five files have the same size.</strong> The short version drops out, although its name looks right.',
  '<strong>Four files begin and end alike.</strong> The concert only had the same size by chance.',
  '<strong>Three hashes match.</strong> The edited film is similar, but a few seconds in the middle differ. Similar is not the same.',
  '<strong>Every byte agrees.</strong> One copy stays, two are extra. Removing them could free 8.4 GB, if you want to.',
];
const COLS = 64;
const LINES = 4;

export function duplicates() {
  const items = $$('#checks li');
  const cards = FILES.map((f) => { const d = document.createElement('div'); d.innerHTML = `<b>${f.name}</b><span>${f.where}, ${f.gb}</span><em></em>`; return d; });
  $('#suspects').append(...cards);
  const c = $<HTMLCanvasElement>('#bytes');
  const g = c.getContext('2d')!;
  let step = -1;
  let raf = 0;
  const data = FILES.map((f) => { const r = random(f.seed); return Array.from({ length: COLS * LINES }, (_, i) => (f.flaw && i % COLS > 30 && i % COLS < 35 ? 0.999 - r() * 0.2 : r())); });

  const draw = (scan: number) => {
    const shown = FILES.map((f, i) => ({ f, i })).filter(({ f }) => f.fails >= step).slice(0, 5);
    g.clearRect(0, 0, c.width, c.height);
    const h = c.height / shown.length;
    const w = c.width / COLS;
    const cell = Math.min(7.6, h / (LINES + 1));
    shown.forEach(({ f, i }, n) => {
      for (let y = 0; y < LINES; y++) for (let x = 0; x < COLS; x++) {
        const edge = x < 7 || x >= COLS - 7;
        const read = step === 0 ? false : step === 1 ? edge : x / COLS <= scan;
        const bad = f.flaw && x > 30 && x < 35 && step === 2 && read;
        const v = data[i][y * COLS + x];
        g.fillStyle = bad ? '#ff9f55' : read ? `rgb(${40 + v * 60} ${150 + v * 85} ${190 + v * 50})` : `rgb(95 125 255 / ${0.1 + v * 0.14})`;
        g.beginPath();
        g.roundRect(x * w + 1, n * h + y * cell * 1.12 + 3, w - 3, cell, 2);
        g.fill();
      }
    });
    if (step >= 2 && scan < 1) { g.fillStyle = '#edf2ff'; g.fillRect(scan * c.width, 0, 2, c.height); }
  };
  const go = (n: number) => {
    step = n;
    items.forEach((li, i) => { li.classList.toggle('done', i < n || n === 3); li.toggleAttribute('aria-current', i === n); if (i === n) li.setAttribute('aria-current', 'step'); });
    cards.forEach((d, i) => {
      const f = FILES[i];
      const out = f.fails <= n;
      d.classList.toggle('out', out);
      d.classList.toggle('hit', n === 3 && i === 0);
      d.classList.toggle('extra', n === 3 && (i === 1 || i === 2));
      $('em', d).textContent = out ? f.why : n === 3 ? (i ? 'Extra copy' : 'Stays') : 'Still possible';
    });
    $('#verdict').innerHTML = SAYS[n];
    cancelAnimationFrame(raf);
    if (calm() || n < 2) { draw(1); return; }
    const t0 = performance.now();
    const run = (t: number) => { const k = Math.min(1, (t - t0) / 1500); draw(k); if (k < 1) raf = requestAnimationFrame(run); };
    raf = requestAnimationFrame(run);
  };
  let timer = 0;
  $$<HTMLButtonElement>('[data-check]').forEach((b) => b.addEventListener('click', () => { clearInterval(timer); go(Number(b.dataset.check)); }));
  go(0);
  // Plays through once when it is first seen. A click takes over.
  whenSeen($('.lab'), () => { if (calm()) return go(3); timer = window.setInterval(() => { if (step >= 3) clearInterval(timer); else go(step + 1); }, 2600); });
}
