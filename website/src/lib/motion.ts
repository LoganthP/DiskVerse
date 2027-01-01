/** Decorative movement can be switched off here or by the system. The choice is remembered. */
const KEY = 'diskverse.motion';
const system = matchMedia('(prefers-reduced-motion: reduce)');
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let off = read() === 'off' || (read() === null && system.matches);
const all = new Set<(calm: boolean) => void>();
export const calm = () => off;
export const onCalm = (f: (calm: boolean) => void) => { all.add(f); f(off); };
export function setCalm(v: boolean) {
  off = v;
  document.documentElement.classList.toggle('calm', v);
  all.forEach((f) => f(v));
}
system.addEventListener('change', () => read() === null && setCalm(system.matches));
document.documentElement.classList.toggle('calm', off);
export function toggleCalm() {
  setCalm(!off);
  try { localStorage.setItem(KEY, off ? 'off' : 'on'); } catch { /* only a convenience */ }
}

/** Runs once when an element comes into view. */
export function whenSeen(el: Element, run: () => void, margin = '0px 0px -25% 0px') {
  const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); run(); } }, { rootMargin: margin });
  o.observe(el);
}
/** Counts to a number that stands in the data. */
export function countTo(el: HTMLElement, to: number, text: (n: number) => string) {
  const from = Number(el.dataset.n ?? 0);
  el.dataset.n = String(to);
  if (off) { el.textContent = text(to); return; }
  const t0 = performance.now();
  const step = (t: number) => {
    if (Number(el.dataset.n) !== to) return;
    const k = Math.min(1, (t - t0) / 650);
    el.textContent = text(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
