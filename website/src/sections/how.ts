import { $$ } from '../lib/dom';

export function how() {
  const steps = $$('#steps li');
  const pics = $$('#how-view img');
  const show = (n: number) => { steps.forEach((s, i) => s.classList.toggle('on', i === n)); pics.forEach((p, i) => p.classList.toggle('on', i === n)); };
  const o = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && show(steps.indexOf(e.target as HTMLElement))), { rootMargin: innerWidth < 980 ? '-62% 0px -34% 0px' : '-48% 0px -48% 0px' });
  steps.forEach((s) => o.observe(s));
  steps.forEach((s, i) => s.addEventListener('pointerenter', () => { if (innerWidth < 980) show(i); }));
  show(0);
}
