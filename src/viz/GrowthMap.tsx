import { hierarchy, treemap } from 'd3-hierarchy';
import { motion } from 'motion/react';
import { useMemo } from 'react';
import { mix, inkOn, type Theme } from '../lib/colors';
import { bytes, delta, key, percent } from '../lib/format';
import { useSize, useTheme } from '../lib/hooks';
import type { LevelChange, Metric, Path } from '../lib/types';

/** Diverging pair with a neutral middle: warm grew, cool shrank. */
const POLES: Record<Theme, { up: string; down: string; mid: string }> = {
  dark: { up: '#e76624', down: '#338ced', mid: '#26333f' }, light: { up: '#e0591a', down: '#257de0', mid: '#dbe3ea' },
};
export function growthColor(before: number, after: number, scale: number, t: Theme): string {
  const p = POLES[t];
  const d = after - before;
  if (!d || !scale) return p.mid;
  return mix(p.mid, d > 0 ? p.up : p.down, Math.min(1, 0.28 + 0.72 * Math.sqrt(Math.abs(d) / scale)));
}

export function GrowthMap({ rows, metric, onOpen, onHover, chosen }: { rows: LevelChange[]; metric: Metric; onOpen: (p: Path, isDir: boolean) => void; onHover?: (r: LevelChange | null) => void; chosen?: string }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const theme = useTheme();
  const b = (r: LevelChange) => (metric === 'logical' ? r.beforeLogical : r.beforeAllocated);
  const a = (r: LevelChange) => (metric === 'logical' ? r.afterLogical : r.afterAllocated);
  const cells = useMemo(() => {
    if (!w || !h) return [];
    const list = rows.filter((r) => Math.max(a(r), b(r)) > 0).slice(0, 180);
    type D = { row?: LevelChange; kids?: D[] };
    const root = hierarchy<D>({ kids: list.map((row) => ({ row })) }, (d) => d.kids).sum((d) => (d.row ? Math.max(a(d.row), b(d.row)) : 0)).sort((x, y) => y.value! - x.value!);
    return treemap<D>().size([w, h]).paddingInner(3)(root).leaves().filter((l) => l.data.row).map((l) => ({ r: l.data.row!, x: l.x0, y: l.y0, w: l.x1 - l.x0, h: l.y1 - l.y0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, w, h, metric]);
  const scale = Math.max(0, ...rows.filter((r) => r.state !== 'unknown').map((r) => Math.abs(a(r) - b(r))));
  return (
    <div ref={ref} className="relative h-full min-h-0 w-full overflow-hidden" data-testid="growth-map">
      {cells.map(({ r, ...c }, i) => {
        const unknown = r.state === 'unknown';
        const bg = unknown ? POLES[theme].mid : growthColor(b(r), a(r), scale, theme);
        const text = unknown ? 'Not comparable' : a(r) === b(r) ? 'No change' : r.state === 'added' ? `New, ${bytes(a(r))}` : r.state === 'removed' ? `Gone, ${bytes(-b(r))}` : delta(a(r) - b(r));
        return (
          <motion.button
            key={key(r.path)} type="button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: Math.min(i * 0.004, 0.16) }}
            title={`${r.name}\n${bytes(b(r))} before, ${bytes(a(r))} after\n${text}${b(r) && !unknown ? ` (${percent(Math.abs(a(r) - b(r)), b(r))})` : ''}`}
            aria-label={`${r.name} ${text}`} aria-pressed={chosen === key(r.path) || undefined} onPointerEnter={() => onHover?.(r)} onPointerLeave={() => onHover?.(null)} onFocus={() => onHover?.(r)} onBlur={() => onHover?.(null)} onClick={() => onOpen(r.path, r.isDir)}
            className="absolute flex flex-col items-start overflow-hidden rounded-[5px] px-2 py-1.5 text-left outline-offset-[-3px] hover:brightness-110 aria-pressed:outline-2 aria-pressed:outline-text"
            style={{ left: c.x, top: c.y, width: c.w, height: c.h, background: bg, color: inkOn(bg), padding: c.w < 24 ? 0 : undefined, ...(unknown ? { backgroundImage: 'repeating-linear-gradient(45deg, transparent 0 5px, var(--line) 5px 6px)' } : {}) }}
          >
            {c.w > 54 && c.h > 22 && <span className="block w-full truncate font-semibold">{r.name}</span>}{' '}
            {c.w > 54 && c.h > 40 && <span className="num block w-full truncate">{text}</span>}
          </motion.button>
        );
      })}
    </div>
  );
}
