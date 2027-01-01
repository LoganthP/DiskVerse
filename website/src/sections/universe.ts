import { files, folders, size, total } from '../lib/data';
import { $, $$, press } from '../lib/dom';
import { calm, onCalm } from '../lib/motion';
import type { Universe } from '../scene/universe';

const TEXT = [
  'Every folder is a cluster. Every sphere is a file, and its volume is its size.',
  'The inner ring shares the circle among the folders. Each file stands on the outer ring, and large ones stand tall.',
  'The whole drive as one rectangle. Each tile is a file, and its area is its size.',
];
const NAMES = ['galaxy', 'sunburst', 'treemap'];

export function universe() {
  const box = $('.universe');
  const stage = $('#stage');
  const explore = $('#explore');
  const views = $$<HTMLButtonElement>('[data-view]');
  const select = $<HTMLSelectElement>('#folder');
  const tip = $('#tip');
  let map: Universe | null = null;
  let view = 0;
  let folder: number | null = null;

  select.append(new Option('All of them', ''), ...folders.map((f, i) => new Option(f.name, String(i))));
  const names = folders.map((f) => { const s = document.createElement('span'); s.innerHTML = `${f.name}<small>${size(f.gb)}</small>`; return s; });
  $('#labels').append(...names);

  const describe = () => {
    const f = folder === null ? null : folders[folder];
    $('#pick-size').textContent = size(f ? f.gb : total);
    $('#pick-note').textContent = f ? `${f.files.length} files, ${Math.round((f.gb / total) * 100)}% of the drive` : `${files.length} files in ${folders.length} folders`;
    $('#crumb').textContent = f ? `/ ${f.name}` : '';
    select.value = folder === null ? '' : String(folder);
    const rows = f ? f.files.slice(0, 5).map((i) => ({ name: files[i].name, gb: files[i].gb, color: f.color, go: null as number | null })) : folders.map((x, i) => ({ name: x.name, gb: x.gb, color: x.color, go: i as number | null })).slice(0, 5);
    $('#pick-list').replaceChildren(...rows.map((r) => {
      const li = document.createElement('li');
      const into = r.go === null ? li : li.appendChild(Object.assign(document.createElement('button'), { type: 'button' }));
      into.innerHTML = `<i style="background:${r.color}"></i><span>${r.name}</span><b>${size(r.gb)}</b>`;
      if (r.go !== null) into.addEventListener('click', () => open(r.go));
      return li;
    }));
  };
  function open(i: number | null) {
    folder = i;
    if (map) { map.folder = i; map.zoom = 1; map.wake(); }
    describe();
  }
  const show = (v: number) => {
    if (v === view && stage.dataset.state === NAMES[v]) return;
    view = v;
    press(views, views[v]);
    $('#view-text').textContent = TEXT[v];
    stage.dataset.state = NAMES[v];
    if (!map) $<HTMLImageElement>('#poster img').src = `${import.meta.env.BASE_URL}poster-${NAMES[v]}.webp`;
  };

  // The scroll position is the single truth for the shape. The buttons only scroll there.
  const steps = () => calm() || !map;
  const place = () => {
    const at = scrollY;
    const top = explore.offsetTop;
    const near = (at - top + innerHeight * 0.55) / (innerHeight * 0.55);
    stage.classList.toggle('near', near > 0.6 && at < box.offsetHeight - innerHeight * 0.6);
    stage.classList.toggle('names', near > 0.75);
    if (!map) return;
    map.stage = Math.min(1, Math.max(0, near));
    if (steps()) { map.state = view; map.wake(); return; }
    const long = explore.offsetHeight - innerHeight;
    const p = Math.min(1, Math.max(0, (at - top) / long));
    const ramp = (a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
    map.state = ramp(0.16, 0.42) + ramp(0.58, 0.84);
    show(Math.round(map.state));
    map.wake();
  };
  views.forEach((b, i) => b.addEventListener('click', () => {
    if (steps()) { show(i); place(); return; }
    scrollTo({ top: explore.offsetTop + (explore.offsetHeight - innerHeight) * [0.05, 0.5, 0.94][i], behavior: 'smooth' });
  }));
  $$<HTMLButtonElement>('[data-zoom]').forEach((b) => b.addEventListener('click', () => { if (map) { map.zoom = Math.min(1.7, Math.max(0.5, map.zoom * Number(b.dataset.zoom))); map.wake(); } }));
  $('#all').addEventListener('click', () => open(null));
  select.addEventListener('change', () => open(select.value === '' ? null : Number(select.value)));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && folder !== null && stage.classList.contains('near')) open(null); });

  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  describe();
  place();

  const start = async () => {
    try {
      const probe = document.createElement('canvas');
      if (!probe.getContext('webgl2')) throw new Error('no WebGL 2');
      const { Universe: U } = await import('../scene/universe');
      map = new U({
        host: stage, canvas: $<HTMLCanvasElement>('#map'), calm: calm(), onPick: open,
        onHover: (f, x, y) => {
          tip.hidden = f === null;
          if (f === null) return;
          tip.innerHTML = `<b>${files[f].name}</b><span>${size(files[f].gb)} in ${folders[files[f].folder].name}</span>`;
          tip.style.transform = `translate(${Math.min(x + 16, innerWidth - 296)}px, ${Math.min(y + 18, innerHeight - 80)}px)`;
        },
      });
      const m = map;
      const on = names.map(() => false);
      m.onFrame = () => {
        if (!stage.classList.contains('names')) return;
        // The heaviest folder comes first. A name that would cover another one steps back.
        const taken: { x: number; y: number }[] = [];
        m.labels().forEach((l, i) => {
          const seen = l.on && (folder === null || folder === i) && !taken.some((t) => Math.abs(t.x - l.x) < 92 && Math.abs(t.y - l.y) < 42);
          if (seen) taken.push(l);
          if (seen !== on[i]) { names[i].style.opacity = seen ? '1' : '0'; on[i] = seen; }
          if (seen) names[i].style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -50%)`;
        });
      };
      names.forEach((n) => { n.style.opacity = '0'; });
      new IntersectionObserver((e) => m.run(e[0].isIntersecting && !document.hidden)).observe(stage);
      document.addEventListener('visibilitychange', () => m.run(!document.hidden && scrollY < box.offsetHeight));
      $('#map').addEventListener('webglcontextlost', () => { stage.classList.remove('live'); });
      onCalm((c) => { m.calm = c; place(); });
      m.run(true);
      place();
      requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add('live')));
      if (import.meta.env.DEV || location.search.includes('probe')) Object.assign(window, { map: m });
    } catch {
      map = null;
      document.documentElement.classList.add('no3d');
      place();
    }
  };
  // The headline comes first; the map follows when the browser has a moment.
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 900 }); else setTimeout(start, 200);
}
