/** Interface timings, kept in memory and shown only on the performance page. */
const kept = new Map<string, { count: number; ms: number[] }>();
export function record(name: string, ms: number) {
  const e = kept.get(name) ?? { count: 0, ms: [] };
  e.count++;
  e.ms.push(ms);
  if (e.ms.length > 240) e.ms.shift();
  kept.set(name, e);
}
export function timings() {
  return [...kept].map(([name, e]) => {
    const s = [...e.ms].sort((a, b) => a - b);
    const at = (q: number) => s[Math.round((s.length - 1) * q)];
    return { name, count: e.count, medianMs: at(0.5), p95Ms: at(0.95), maxMs: at(1) };
  });
}
/** Time from now until the next frame has been painted. */
export function untilPaint(name: string) {
  const t = performance.now();
  requestAnimationFrame(() => setTimeout(() => record(name, performance.now() - t)));
}
