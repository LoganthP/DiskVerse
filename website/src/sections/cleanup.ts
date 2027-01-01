import { size } from '../lib/data';
import { $, $$ } from '../lib/dom';

interface Item { name: string; where: string; why: string; gb: number; care?: string }
const ITEMS: Item[] = [
  { name: 'Goa trip (1).mp4', where: 'Downloads', why: 'Verified duplicate. Another copy stays in Videos.', gb: 4.2 },
  { name: 'Old laptop.zip', where: 'Backups', why: 'Archive, unchanged for 3.1 years.', gb: 11.6 },
  { name: 'setup.zip', where: 'Downloads', why: 'Downloaded twice, same size.', gb: 2.3 },
  { name: 'level.pak', where: 'Games', why: 'Large file in a program folder.', gb: 7.9, care: 'Needs care: a game may still use it.' },
];
const icon = (n: string) => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
const sum = (l: Item[]) => l.reduce((a, i) => a + i.gb, 0);
const count = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

export function cleanup() {
  const desk = $('#desk');
  let picked = new Set<number>();
  let moved: number[] = [];
  const rail = (n: number) => $$('#rail li').forEach((li, i) => { li.classList.toggle('done', i < n); if (i === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
  const row = (i: Item, extra = '') => `<li><div class="row"><b>${i.name}<small>${i.where}</small>${extra}</b><span class="gb">${size(i.gb)}</span></div></li>`;
  const on = (sel: string, f: () => void) => $(sel, desk)?.addEventListener('click', f);
  const focus = () => $<HTMLElement>('h3', desk).focus({ preventScroll: true });
  const head = (h: string, p: string) => `<h3 tabindex="-1">${h}</h3><p>${p}</p>`;

  const discover = (first = false) => {
    rail(0);
    const end = () => { const l = [...picked].map((i) => ITEMS[i]); $('.end p', desk).textContent = l.length ? `${count(l.length)}, ${size(sum(l))}` : 'Nothing chosen'; $<HTMLButtonElement>('.btn', desk).disabled = !l.length; };
    desk.innerHTML = `${head('Worth a look', 'Each candidate says why it is here. None is chosen for you.')}<ul>${ITEMS.map((i, n) => `<li><label><input type="checkbox" data-n="${n}" ${picked.has(n) ? 'checked' : ''}/><b>${i.name}<small>${i.why}</small>${i.care ? `<small class="care">${i.care}</small>` : ''}</b><span class="gb">${size(i.gb)}</span></label></li>`).join('')}</ul><div class="end"><p></p><div class="acts"><button type="button" class="btn">Add to review</button></div></div>`;
    $$<HTMLInputElement>('input', desk).forEach((c) => c.addEventListener('change', () => { const n = Number(c.dataset.n); if (c.checked) picked.add(n); else picked.delete(n); end(); }));
    on('.btn', review);
    end();
    if (!first) focus();
  };
  const review = () => {
    rail(1);
    const l = [...picked].map((i) => ITEMS[i]);
    desk.innerHTML = `${head('Your review list', 'It waits here as long as you like. Nothing has been moved.')}<ul>${l.map((i) => row(i)).join('')}</ul><div class="end"><p>${count(l.length)}, ${size(sum(l))}</p><div class="acts"><button type="button" class="btn quiet">Back</button><button type="button" class="btn go">Check and move</button></div></div>`;
    on('.quiet', () => discover()); on('.go', approve);
    focus();
  };
  const approve = () => {
    rail(2);
    const l = [...picked].map((i) => ITEMS[i]);
    const care = l.some((i) => i.care);
    desk.innerHTML = `${head(`Move ${count(l.length)} to the Recycle Bin?`, 'Each file was just checked on disk: still there, still unchanged, not protected.')}<ul>${l.map((i) => row(i, `<small>${i.care ?? 'Unchanged since the review'}</small>`)).join('')}</ul>${care ? '<label style="padding-inline:0"><input type="checkbox" id="care"/><span>I checked the file that needs care</span></label>' : ''}<div class="end"><p>${size(sum(l))} once you empty the bin</p><div class="acts"><button type="button" class="btn quiet">Keep everything</button><button type="button" class="btn go" ${care ? 'disabled' : ''}>Move to Recycle Bin</button></div></div>`;
    $('#care', desk)?.addEventListener('change', (e) => { $<HTMLButtonElement>('.go', desk).disabled = !(e.target as HTMLInputElement).checked; });
    on('.quiet', () => discover()); on('.go', () => { moved = [...picked]; execute(); });
    focus();
  };
  const execute = () => {
    rail(3);
    const l = moved.map((i) => ITEMS[i]);
    desk.innerHTML = l.length
      ? `${head('In the Recycle Bin', 'The result is recorded for each file. Free space grows when you empty the bin, not before.')}<ul>${moved.map((n) => `<li><div class="row"><b>${ITEMS[n].name}<small>Can be restored to ${ITEMS[n].where}</small></b><button type="button" class="btn small quiet" data-back="${n}" aria-label="Restore ${ITEMS[n].name}">${icon('undo')}Restore</button></div></li>`).join('')}</ul><div class="end"><p>${size(sum(l))} waiting in the bin</p><div class="acts"><button type="button" class="btn quiet again">Start again</button></div></div>`
      : `${head('Everything is back', 'Restored to where it was. That is the point of the Recycle Bin.')}<div class="end"><div class="acts"><button type="button" class="btn quiet again">Start again</button></div></div>`;
    $$<HTMLButtonElement>('[data-back]', desk).forEach((b) => b.addEventListener('click', () => { moved = moved.filter((n) => n !== Number(b.dataset.back)); execute(); }));
    on('.again', () => { picked = new Set(); discover(); });
    focus();
  };
  discover(true);
}
