import { motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { bytes, date, dateTime, delta, plural, sizeOf, unitStep } from '../lib/format';
import { useSize } from '../lib/hooks';
import type { Metric, Snapshot } from '../lib/types';

export type Bucket = 'all' | 'day' | 'week' | 'month';

export function bucketOf(ms: number, b: Bucket): number {
  const d = new Date(ms);
  if (b === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (b === 'week') day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return b === 'all' ? ms : day.getTime();
}
/** The last scan of each period: a snapshot, not an average or an interpolation. */
export function thin(list: Snapshot[], b: Bucket): Snapshot[] {
  if (b === 'all') return list;
  const m = new Map<number, Snapshot>();
  for (const s of list) m.set(bucketOf(s.started, b), s);
  return [...m.values()];
}

/** Round axis steps in the unit people read. */
export function ticks(max: number, step: number): number[] {
  if (max <= 0) return [0];
  const unit = step ** Math.floor(Math.log(max) / Math.log(step));
  const raw = max / unit / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 2.5, 5, 10].map((n) => n * mag).find((n) => n >= raw)! * unit;
  return Array.from({ length: Math.ceil(max / nice) + 1 }, (_, i) => i * nice);
}

/** `close` starts the axis near the smallest value, so small changes on a large drive become visible. */
export function Timeline({ list, metric, pair, onPick, close = false }: { list: Snapshot[]; metric: Metric; pair: [number, number] | null; onPick: (id: number) => void; close?: boolean }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 148;
  const pad = { l: 58, r: 22, t: 14, b: 24 };
  const g = useMemo(() => {
    const [t0, t1] = [list[0].started, list.at(-1)!.started];
    const vals = list.map((s) => sizeOf(s, metric));
    const [low, high] = [Math.min(...vals), Math.max(...vals)];
    let ys = ticks(high, unitStep());
    if (close && high > low) {
      const gaps = ticks(high - low, unitStep());
      const step = gaps[1] ?? 1;
      const from = Math.floor(low / step) * step;
      ys = Array.from({ length: Math.ceil((high - from) / step) + 1 }, (_, i) => from + i * step);
    }
    const base = ys[0];
    const top = Math.max(ys.at(-1)! - base, 1);
    const x = (t: number) => pad.l + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * Math.max(1, w - pad.l - pad.r);
    const y = (v: number) => pad.t + (1 - (v - base) / top) * (h - pad.t - pad.b);
    return { ys, y, pts: list.map((s) => ({ s, x: x(s.started), y: y(sizeOf(s, metric)) })) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, metric, w, close]);
  const line = g.pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
  const at = hover !== null ? g.pts[hover] : null;
  const prev = hover ? g.pts[hover - 1] : null;
  const near = (cx: number) => g.pts.reduce((b, p, i) => (Math.abs(p.x - cx) < Math.abs(g.pts[b].x - cx) ? i : b), 0);
  return (
    <div ref={ref} className="relative" data-testid="timeline">
      {w > 0 && (
        <svg width={w} height={h} role="group" aria-label="Storage at each scan"
          onPointerMove={(e) => setHover(near(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setHover(null)}
          onClick={() => hover !== null && onPick(g.pts[hover].s.id)}>
          {g.ys.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={g.y(v)} y2={g.y(v)} stroke="var(--line)" />
              <text x={pad.l - 9} y={g.y(v)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--dim)">{v ? bytes(v) : '0'}</text>
            </g>
          ))}
          {g.pts.length > 1 && !close && <path d={`${line}L${g.pts.at(-1)!.x} ${g.y(0)}L${g.pts[0].x} ${g.y(0)}Z`} fill="var(--solid)" opacity={0.07} />}
          <motion.path key={`${list.length}${metric}${close}`} d={line} fill="none" stroke="var(--solid)" strokeWidth={2} strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6 }} />
          {at && <line x1={at.x} x2={at.x} y1={pad.t} y2={h - pad.b} stroke="var(--dim)" strokeDasharray="3 3" />}
          {g.pts.map((p, i) => {
            const n = pair ? pair.indexOf(p.s.id) : -1;
            return (
              <g key={p.s.id} role="button" tabIndex={0} aria-label={`${dateTime(p.s.started)}: ${bytes(sizeOf(p.s, metric))}${n >= 0 ? `, selected, ${n + 1}` : ''}`}
                onFocus={() => setHover(i)} onBlur={() => setHover(null)} onKeyDown={(e) => e.key === 'Enter' && onPick(p.s.id)} style={{ cursor: 'pointer' }}>
                <circle cx={p.x} cy={p.y} r={n >= 0 ? 8 : i === hover ? 6 : g.pts.length > 60 ? 2.5 : 4.5} fill={n >= 0 ? 'var(--solid)' : 'var(--panel-solid)'} stroke="var(--solid)" strokeWidth={2} />
                {n >= 0 && <text aria-hidden x={p.x} y={p.y + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={10} fontWeight={700} fill="var(--onsolid)">{n + 1}</text>}
              </g>
            );
          })}
          <text x={pad.l} y={h - 6} fontSize={11} fill="var(--dim)">{date(list[0].started)}</text>
          {list.length > 1 && <text x={w - pad.r} y={h - 6} fontSize={11} textAnchor="end" fill="var(--dim)">{date(list.at(-1)!.started)}</text>}
        </svg>
      )}
      {at && (
        <div role="tooltip" className="sheet pointer-events-none absolute top-1 z-10 px-3 py-2" style={{ borderRadius: 10, left: Math.min(Math.max(0, at.x + 12), w - 230) }}>
          <div className="font-semibold">{dateTime(at.s.started)}</div>
          <div className="num text-soft">{bytes(sizeOf(at.s, metric))} in {plural(at.s.files, 'file')}</div>
          {prev && <div className="num text-soft">{delta(sizeOf(at.s, metric) - sizeOf(prev.s, metric))} since the scan before</div>}
          {at.s.status === 'partial' && <div className="text-warn">Some locations could not be read</div>}
        </div>
      )}
    </div>
  );
}
