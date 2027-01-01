import './style.css';
import { $, $$ } from './lib/dom';
import { onCalm, toggleCalm } from './lib/motion';
import { cleanup } from './sections/cleanup';
import { download } from './sections/download';
import { duplicates } from './sections/duplicates';
import { features } from './sections/features';
import { gallery } from './sections/gallery';
import { how } from './sections/how';
import { space } from './sections/space';
import { time } from './sections/time';
import { universe } from './sections/universe';

// Each part stands alone: a fault in one must not take the others with it.
for (const part of [universe, space, duplicates, time, cleanup, gallery, how, features, download]) {
  try { Promise.resolve(part()).catch((e) => console.error(e)); } catch (e) { console.error(e); }
}

const nav = $('.nav');
const menu = $<HTMLButtonElement>('.menu');
const links = $$<HTMLAnchorElement>('#menu a');
const toggle = (on: boolean) => { nav.classList.toggle('open', on); menu.setAttribute('aria-expanded', String(on)); };
menu.addEventListener('click', () => toggle(!nav.classList.contains('open')));
links.forEach((a) => a.addEventListener('click', () => toggle(false)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { toggle(false); menu.focus(); } });
document.addEventListener('pointerdown', (e) => { if (!nav.contains(e.target as Node)) toggle(false); });
const parts = links.map((a) => $(a.getAttribute('href')!));
const mark = () => {
  nav.classList.toggle('solid', scrollY > innerHeight * 0.25);
  const y = innerHeight * 0.4;
  const at = parts.findIndex((p) => { const b = p.getBoundingClientRect(); return b.top <= y && b.bottom > y; });
  links.forEach((a, i) => (i === at ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
};
addEventListener('scroll', mark, { passive: true });
mark();

const motion = $('#motion');
motion.addEventListener('click', toggleCalm);
onCalm((c) => { motion.setAttribute('aria-pressed', String(c)); $('span', motion).textContent = c ? 'Turn animation on' : 'Turn animation off'; $('use', motion).setAttribute('href', c ? '#i-play' : '#i-pause'); });
