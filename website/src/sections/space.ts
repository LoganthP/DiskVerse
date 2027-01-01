import { age, files, folders, KIND_COLOR, size, total, type Kind } from '../lib/data';
import { $, $$, press } from '../lib/dom';
import { countTo, whenSeen } from '../lib/motion';

type Row = { name: string; note: string; gb: number; color: string };
interface Answer { has: (i: number) => boolean; rows: Row[]; note: string }
const row = (i: number, note = folders[files[i].folder].name): Row => ({ name: files[i].name, note, gb: files[i].gb, color: folders[files[i].folder].color });
const top = (ids: number[], note?: (i: number) => string) => [...ids].sort((a, b) => files[b].gb - files[a].gb).slice(0, 6).map((i) => row(i, note?.(i)));

const all = files.map((_, i) => i);
const ASK: Record<string, () => Answer> = {
  files: () => { const ids = [...all].sort((a, b) => files[b].gb - files[a].gb).slice(0, 20); const s = new Set(ids); return { has: (i) => s.has(i), rows: top(ids), note: `in the 20 largest of ${files.length} files` }; },
  folders: () => ({ has: (i) => files[i].folder < 3, rows: folders.slice(0, 6).map((f) => ({ name: f.name, note: `${f.files.length} files`, gb: f.gb, color: f.color })), note: 'in the three heaviest folders' }),
  kinds: () => {
    const by = new Map<Kind, { gb: number; n: number }>();
    files.forEach((f) => { const k = by.get(f.kind) ?? { gb: 0, n: 0 }; k.gb += f.gb; k.n++; by.set(f.kind, k); });
    const rows = [...by].sort((a, b) => b[1].gb - a[1].gb).slice(0, 6).map(([k, v]) => ({ name: k, note: `${v.n} files`, gb: v.gb, color: KIND_COLOR[k] }));
    return { has: (i) => files[i].kind === rows[0].name, rows, note: 'of video, the heaviest kind' };
  },
  old: () => { const ids = all.filter((i) => files[i].days > 730); const s = new Set(ids); return { has: (i) => s.has(i), rows: top(ids, (i) => `unchanged for ${age(files[i].days)}`), note: 'not changed for two years. Old does not mean unneeded, so you decide' }; },
  archives: () => { const ids = all.filter((i) => files[i].kind === 'Archives' || files[i].kind === 'Disk images'); const s = new Set(ids); return { has: (i) => s.has(i), rows: top(ids), note: 'in archives and disk images, often already unpacked somewhere else' }; },
};

export function space() {
  const strip = $('#strip');
  // The smallest files would be thinner than a pixel. They share one segment per folder.
  const parts: { ids: number[]; el: HTMLElement }[] = [];
  folders.forEach((f) => {
    const big = f.files.filter((i) => files[i].gb > 0.9);
    const rest = f.files.filter((i) => files[i].gb <= 0.9);
    [...big.map((i) => [i]), rest].filter((g) => g.length).forEach((ids) => {
      const el = document.createElement('i');
      el.style.flexGrow = String(ids.reduce((a, i) => a + files[i].gb, 0));
      el.style.background = f.color;
      parts.push({ ids, el });
      strip.append(el);
    });
  });
  const buttons = $$<HTMLButtonElement>('[data-ask]');
  const ask = (b: HTMLButtonElement) => {
    const a = ASK[b.dataset.ask!]();
    press(buttons, b);
    const gb = all.filter(a.has).reduce((s, i) => s + files[i].gb, 0);
    countTo($('#ask-gb'), gb, (n) => `${n.toFixed(0)} GB`);
    $('#ask-note').textContent = `${a.note}. That is ${Math.round((gb / total) * 100)}% of this drive.`;
    parts.forEach((p) => p.el.classList.toggle('off', p.ids.filter(a.has).length * 2 < p.ids.length));
    $('#ask-list').replaceChildren(...a.rows.map((r) => {
      const li = document.createElement('li');
      li.innerHTML = `<i style="background:${r.color}"></i><span>${r.name}<small>${r.note}</small></span><b>${size(r.gb)}</b>`;
      return li;
    }));
  };
  buttons.forEach((b) => b.addEventListener('click', () => ask(b)));
  ask(buttons[0]);
  $('#ask-gb').dataset.n = '0';
  whenSeen($('.answer'), () => ask(buttons.find((b) => b.ariaPressed === 'true')!), '0px');
}
