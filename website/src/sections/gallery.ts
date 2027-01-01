import { $, $$, press } from '../lib/dom';

const SHOTS: [file: string, name: string, text: string][] = [
  ['center', 'Command Center', 'Every drive at a glance, with what was scanned and what the system says is used.'],
  ['galaxy', '3D Galaxy', 'Folders as clusters in space. Click to select, double click to fly in, Escape to come back.'],
  ['sunburst', '3D Sunburst', 'Folders inside folders as rings, each level further out.'],
  ['universe', 'Storage Universe', 'The treemap with folder list and details, all in step with each other.'],
  ['large', 'Large Files', 'Filter and sort, tick several, and review or move them together.'],
  ['duplicates', 'Duplicate Finder', 'Groups verified byte by byte. One copy always stays.'],
  ['intelligence', 'Intelligence', 'Findings with the numbers behind them, and charts that lead to the files.'],
  ['time', 'Storage Time Machine', 'Two scans side by side: what grew, what is new, what is gone.'],
  ['planner', 'Smart Cleanup Planner', 'Candidates with a score and the reasons for it. Nothing is chosen for you.'],
  ['compare', 'Folder Comparison', 'Any two folders or drives, level by level.'],
];
const src = (f: string) => `${import.meta.env.BASE_URL}shots/${f}.webp`;

export function gallery() {
  const reel = $('#reel');
  const light = $<HTMLDialogElement>('#light');
  let at = 0;
  const slides = SHOTS.map(([f, name], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<img src="${src(f)}" width="1600" height="1000" alt="${name} in DiskVerse" loading="lazy" decoding="async"/>`;
    b.addEventListener('click', () => (i === at ? open() : go(i)));
    return b;
  });
  reel.append(...slides);
  const tabs = SHOTS.map(([, name], i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.addEventListener('click', () => go(i)); return b; });
  $('#thumbs').append(...tabs);
  const go = (n: number) => {
    at = (n + SHOTS.length) % SHOTS.length;
    slides.forEach((s, i) => {
      let d = i - at;
      if (d > SHOTS.length / 2) d -= SHOTS.length; else if (d < -SHOTS.length / 2) d += SHOTS.length;
      s.dataset.at = String(Math.max(-2, Math.min(2, d)));
      s.tabIndex = d === 0 ? 0 : -1;
      s.setAttribute('aria-label', d === 0 ? `Enlarge ${SHOTS[i][1]}` : `Show ${SHOTS[i][1]}`);
      s.ariaHidden = String(d !== 0);
    });
    press(tabs, tabs[at]);
    const [f, name, text] = SHOTS[at];
    $('#shot-text').innerHTML = `<strong>${name}.</strong> ${text}`;
    if (light.open) { const img = $<HTMLImageElement>('img', light); img.src = src(f); img.alt = `${name} in DiskVerse`; $('figcaption', light).textContent = `${name}. ${text}`; }
  };
  const open = () => { light.showModal(); go(at); };
  $('#prev').addEventListener('click', () => go(at - 1));
  $('#next').addEventListener('click', () => go(at + 1));
  $('.close', light).addEventListener('click', () => light.close());
  $$<HTMLButtonElement>('[data-go]', light).forEach((b) => b.addEventListener('click', () => go(at + Number(b.dataset.go))));
  light.addEventListener('click', (e) => { if (e.target === light || (e.target as Element).tagName === 'FIGURE') light.close(); });
  const keys = (e: KeyboardEvent) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); go(at + d); } };
  reel.addEventListener('keydown', keys);
  light.addEventListener('keydown', keys);
  let from = 0;
  reel.addEventListener('touchstart', (e) => { from = e.touches[0].clientX; }, { passive: true });
  reel.addEventListener('touchend', (e) => { const d = e.changedTouches[0].clientX - from; if (Math.abs(d) > 40) go(at - Math.sign(d)); }, { passive: true });
  go(0);
}
