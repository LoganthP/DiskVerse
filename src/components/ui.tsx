import { AlertTriangle, Check, ChevronDown, Info, LoaderCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Children, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent as RKey, type PointerEvent as RPointer, type ReactNode } from 'react';
import { CATS, LABEL, LEGEND, palette } from '../lib/colors';
import { bytes, percent, sizeOf } from '../lib/format';
import { useCalm, useTheme } from '../lib/hooks';
import { useMetric } from '../lib/store';
import type { Category, CatStat, Path } from '../lib/types';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'solid' | 'ghost' | 'danger'; icon?: ReactNode; busy?: boolean };
export function Button({ kind, icon, busy, children, className = '', ...p }: BtnProps) {
  return (
    <button type="button" title={children ? undefined : p['aria-label']} {...p} disabled={p.disabled || busy} className={`btn ${kind ?? ''} ${children ? '' : 'icon'} ${className}`}>
      {busy ? <LoaderCircle size={14} className="spin" /> : icon}
      {children}
    </button>
  );
}

export function Page({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-4 pt-1.5 pb-3">
      <header className="flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-1.5">
        <h1 className="text-[19px] font-semibold tracking-[-0.015em]">{title}</h1>
        {note && <div className="min-w-0 truncate text-soft">{note}</div>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
      </header>
      {children}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 p-5 text-center">
      {icon && <div className="mb-1 text-dim">{icon}</div>}
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {children && <div className="max-w-[46ch] text-soft">{children}</div>}
      {action && <div className="mt-2 flex gap-2">{action}</div>}
    </div>
  );
}

export const Skeleton = ({ className = '' }: { className?: string }) => <div className={`skeleton ${className}`} aria-hidden />;
/** Placeholder rows in the shape of the list that is loading. */
export function SkeletonRows({ rows = 12, height = 30, className = '' }: { rows?: number; height?: number; className?: string }) {
  return (
    <div className={`grid min-h-0 flex-1 content-start gap-1.5 overflow-hidden ${className}`} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="w-full" />).map((x, i) => <div key={i} style={{ height, opacity: 1 - i / (rows * 1.25) }} className="[&>*]:h-full">{x}</div>)}
    </div>
  );
}
export function Failed({ message }: { message: string }) {
  return <Empty icon={<AlertTriangle size={26} />} title="This could not be loaded">{message}</Empty>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-[9px] border border-line bg-hover p-[2px]">
      {options.map((o) => (
        <button
          key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}
          className="relative flex h-[26px] items-center gap-1.5 rounded-[7px] px-2.5 font-medium text-soft aria-pressed:text-text"
        >
          {o.id === value && (
            <motion.span layoutId={`seg-${label}`} className="absolute inset-0 rounded-[7px] bg-raised" transition={{ duration: 0.18 }} />
          )}
          <span className="relative flex items-center gap-1.5">{o.icon}{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Check2({ on, onChange, label, disabled }: { on: boolean | 'mixed'; onChange: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onChange(); }}
      className="-m-1 grid size-[25px] shrink-0 place-items-center rounded-[7px] disabled:opacity-35"
    >
      <span className={`grid size-[17px] place-items-center rounded-[5px] border ${on ? 'border-transparent bg-solid text-onsolid' : 'border-dim/60'}`}>
        {on === true && <Check size={12} strokeWidth={3} />}
        {on === 'mixed' && <span className="h-[2px] w-2 rounded bg-onsolid" />}
      </span>
    </button>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`flex h-[22px] w-[38px] shrink-0 items-center rounded-full border border-line p-[2px] ${on ? 'justify-end bg-solid' : 'bg-raised'}`}
    >
      <motion.span layout transition={{ duration: 0.16 }} className={`size-4 rounded-full ${on ? 'bg-onsolid' : 'bg-dim'}`} />
    </button>
  );
}

export function Modal({ title, onClose, children, footer, width = 560 }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const calm = useCalm();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[data-autofocus], input, button:not([data-close])')?.focus();
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const f = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]') ?? [])];
      const edge = e.shiftKey ? f[0] : f.at(-1);
      if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0])?.focus(); }
    };
    document.addEventListener('keydown', on, true);
    return () => { document.removeEventListener('keydown', on, true); before?.focus?.(); };
  }, [onClose]);
  return (
    <motion.div
      className="fixed inset-0 z-40 grid place-items-center bg-[rgb(4_10_16/0.5)] p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      exit={{ opacity: 0 }} transition={{ duration: 0.14 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        ref={ref} role="dialog" aria-modal="true" aria-label={title} className="sheet flex max-h-full w-full flex-col" style={{ maxWidth: width }}
        initial={calm ? false : { scale: 0.97, y: 8 }} animate={{ scale: 1, y: 0 }} exit={calm ? undefined : { scale: 0.98, y: 4 }}
        transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
          <Button kind="ghost" icon={<X size={16} />} aria-label="Close" data-close onClick={onClose} />
        </div>
        <div className="scroll min-h-0 flex-1 px-5 pb-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </motion.div>
    </motion.div>
  );
}
export const Presence = AnimatePresence;

export function Banner({ tone = 'info', children, action }: { tone?: 'info' | 'warn'; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="glass flex items-center gap-2.5 px-3 py-2 text-soft">
      {tone === 'warn' ? <AlertTriangle size={15} className="shrink-0 text-warn" /> : <Info size={15} className="shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export const Dot = ({ cat }: { cat: Category }) => (
  <span className="inline-block size-[9px] shrink-0 rounded-[3px]" style={{ background: palette(useTheme())[cat] }} />
);

/** Composition of a folder: one bar, plus the same numbers as a readable list. */
export function CategoryBar({ cats, list = true, height = 10, onPick, columns = 1 }: { cats: CatStat[]; list?: boolean; height?: number; onPick?: (c: Category) => void; columns?: 1 | 2 }) {
  const metric = useMetric();
  const colors = palette(useTheme());
  const rows = LEGEND.map((cat) => ({ cat, stat: cats[CATS.indexOf(cat)], size: sizeOf(cats[CATS.indexOf(cat)] ?? { logical: 0, allocated: 0 }, metric) }))
    .filter((r) => r.size > 0);
  const total = rows.reduce((a, r) => a + r.size, 0);
  if (!total) return <p className="text-dim">No file data here.</p>;
  return (
    <div>
      <div className="flex w-full gap-[2px] overflow-hidden rounded-[4px]" style={{ height }} aria-hidden>
        {rows.map((r) => (
          <motion.span
            key={r.cat} title={`${LABEL[r.cat]}: ${bytes(r.size)}`} style={{ background: colors[r.cat], minWidth: 2 }}
            initial={false} animate={{ flexGrow: r.size / total }} transition={{ duration: 0.35 }} className="basis-0"
          />
        ))}
      </div>
      {list && (
        <ul className={`mt-2 grid gap-x-6 gap-y-px ${columns === 2 ? 'grid-cols-2' : ''}`}>
          {[...rows].sort((a, b) => b.size - a.size).map((r) => {
            const line = <><Dot cat={r.cat} /><span className="min-w-0 flex-1 truncate text-left">{LABEL[r.cat]}</span>
              <span className="num text-soft">{bytes(r.size)}</span><span className="num w-[42px] text-right text-dim">{percent(r.size, total)}</span></>;
            return (
              <li key={r.cat} className="min-w-0">
                {onPick ? <button type="button" title={`Show ${LABEL[r.cat].toLowerCase()} on the map`} className="row -mx-1.5 h-[25px] w-[calc(100%+12px)] gap-2 px-1.5" onClick={() => onPick(r.cat)}>{line}</button>
                  : <span className="flex h-[25px] items-center gap-2">{line}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function Meter({ value, label }: { value: number; label: string }) {
  return (
    <div className="h-[7px] w-full overflow-hidden rounded-full bg-raised" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <motion.div className="h-full rounded-full bg-solid" initial={{ width: 0 }} animate={{ width: `${Math.min(100, value * 100)}%` }} transition={{ duration: 0.6, ease: [0.2, 0.7, 0.2, 1] }} />
    </div>
  );
}

export function SortHead<K extends string>({ id, sort, desc, onSort, children, className = '' }: {
  id: K; sort: K; desc: boolean; onSort: (k: K, desc: boolean) => void; children: ReactNode; className?: string;
}) {
  const on = sort === id;
  return (
    <button type="button" className={`th ${className}`} aria-pressed={on} onClick={() => onSort(id, on ? !desc : id !== 'name')}>
      {children}
      <ChevronDown size={12} className={`transition-transform ${on ? '' : 'opacity-0'} ${desc ? '' : 'rotate-180'}`} />
    </button>
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded-[5px] border border-line bg-hover px-1.5 py-px font-sans text-[11px] text-soft">{children}</kbd>
);

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-dim">{label}</div>
      <div className="num truncate text-[19px] leading-tight font-semibold tracking-[-0.02em]" title={typeof value === 'string' ? value : undefined}>{value}</div>
      {sub && <div className="truncate text-soft" title={typeof sub === 'string' ? sub : undefined}>{sub}</div>}
    </div>
  );
}

/** A location that shortens in the middle: the last folder is what people look for. */
export function PathText({ path, className = '', top = 'Top level' }: { path: Path; className?: string; top?: string }) {
  if (!path.length) return <span className={`truncate ${className}`}>{top}</span>;
  return (
    <span className={`flex min-w-0 ${className}`} title={path.join(' / ')}>
      {path.length > 1 && <span className="min-w-0 truncate">{path.slice(0, -1).join(' / ')}</span>}
      <span className={path.length > 1 ? 'max-w-[70%] shrink-0 truncate whitespace-pre' : 'truncate'}>{path.length > 1 ? ' / ' : ''}{path.at(-1)}</span>
    </span>
  );
}

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* only a convenience */ } },
};
/** A side panel people can resize with the pointer or the arrow keys. The width is remembered. */
export function Side({ id, side = 'right', width, min = 240, max = 460, children, className = '', label, testid, fit: snug }: {
  id: string; side?: 'left' | 'right'; width: number; min?: number; max?: number; children: ReactNode; className?: string; label: string; testid?: string;
  /** Only as tall as its content. */
  fit?: boolean;
}) {
  const fit = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  const [w, set] = useState(() => fit(Number(store.get(`dv.${id}`)) || width));
  const from = useRef<{ x: number; w: number } | null>(null);
  const put = (n: number) => { set(fit(n)); store.set(`dv.${id}`, String(fit(n))); };
  const dir = side === 'right' ? -1 : 1;
  const grip = (
    <div
      role="separator" aria-orientation="vertical" aria-label={`Resize ${label.toLowerCase()}`} aria-valuenow={w} aria-valuemin={min} aria-valuemax={max} tabIndex={0} className="grip" title="Drag to resize, double click to reset"
      onPointerDown={(e: RPointer<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, w }; }}
      onPointerMove={(e) => from.current && set(fit(from.current.w + dir * (e.clientX - from.current.x)))}
      onPointerUp={() => { if (from.current) put(w); from.current = null; }} onDoubleClick={() => put(width)}
      onKeyDown={(e: RKey) => { const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); put(w + dir * d); } }}
    />
  );
  return (
    <>
      {side === 'right' && grip}
      <aside className={`glass relative flex min-h-0 shrink-0 flex-col overflow-hidden ${snug ? 'max-h-full self-start' : ''} ${className}`} style={{ width: w, maxWidth: '42%' }} aria-label={label} data-testid={testid}>{children}</aside>
      {side === 'left' && grip}
    </>
  );
}

export interface Bar { id: string; label: ReactNode; title?: string; value: number; text: string; note?: string; cat?: Category; run?: () => void }
/** Ranked magnitudes on one shared scale. */
export function Bars({ rows, label, labelWidth = '34%' }: { rows: Bar[]; label: string; labelWidth?: string }) {
  const colors = palette(useTheme());
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="grid gap-px">
      {rows.map((r) => {
        const line = (
          <>
            <span className="min-w-0 shrink-0 truncate text-left" style={{ width: labelWidth }}>{r.label}</span>
            <span className="h-[8px] min-w-0 flex-1"><span className="block h-full rounded-r-[4px]" style={{ width: `${(r.value / top) * 100}%`, minWidth: r.value ? 2 : 0, background: r.cat ? colors[r.cat] : 'color-mix(in srgb, var(--dim) 75%, transparent)' }} /></span>
            <span className="num shrink-0 text-right">{r.text}</span>{r.note !== undefined && <span className="num w-[72px] shrink-0 truncate text-right text-dim">{r.note}</span>}
          </>
        );
        return <li key={r.id} className="min-w-0">{r.run
          ? <button type="button" title={r.title} onClick={r.run} className="row -mx-1.5 h-full min-h-[27px] w-[calc(100%+12px)] gap-3 px-1.5">{line}</button>
          : <span title={r.title} className="flex h-[27px] items-center gap-3">{line}</span>}</li>;
      })}
    </ul>
  );
}

export function Panel({ title, note, action, children, className = '', testid }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; testid?: string }) {
  return (
    <section className={`glass card flex min-w-0 flex-col ${className}`} aria-label={title} data-testid={testid}>
      <div className="mb-1.5 flex min-h-[22px] items-baseline gap-2"><h2 className="shrink-0 font-semibold">{title}</h2>{note && <span className="min-w-0 truncate text-dim">{note}</span>}{action && <span className="ml-auto shrink-0">{action}</span>}</div>
      {children}
    </section>
  );
}
const GUTTER = 12;
/**
 * Cards in columns of equal width, in reading order: each goes to the column that is shortest so
 * far. Heights come from the content, and the distance between cards is the same everywhere.
 */
export function Cards({ children, min = 340, max = 4, label }: { children: ReactNode; min?: number; max?: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const place = () => {
      const n = Math.max(1, Math.min(max, Math.floor((el.clientWidth + GUTTER) / (min + GUTTER))));
      setCols(n);
      const cards = [...el.children] as HTMLElement[];
      const ends = Array<number>(n).fill(0);
      const last: (HTMLElement | undefined)[] = Array(n).fill(undefined);
      // Natural heights, not those of cards that were stretched before.
      for (const c of cards) c.dataset.fill = '';
      const size = cards.map((c) => Math.ceil((c.firstElementChild as HTMLElement).offsetHeight));
      cards.forEach((c, i) => {
        const at = ends.indexOf(Math.min(...ends));
        c.style.gridArea = `${ends[at] + 1} / ${at + 1} / span ${size[i] + GUTTER} / span 1`;
        ends[at] += size[i] + GUTTER;
        last[at] = c;
      });
      // Columns that end almost together end exactly together.
      const end = Math.max(...ends);
      last.forEach((c, i) => {
        if (!c || ends[i] === end || end - ends[i] > 72) return;
        const [from, col] = c.style.gridArea.split(' / ');
        c.style.gridArea = `${from} / ${col} / ${end + 1} / span 1`;
        c.dataset.fill = 'true';
      });
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    for (const c of el.children) watch.observe(c.firstElementChild!);
    return () => watch.disconnect();
  }, [min, max, children]);
  return (
    <div ref={box} role="group" aria-label={label} className="cards" style={{ gridTemplateColumns: `repeat(${cols || 1}, minmax(0, 1fr))` }}>
      {Children.toArray(children).map((c, i) => <div key={(c as { key?: string }).key ?? i}><div>{c}</div></div>)}
    </div>
  );
}
export const Link = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <button type="button" className="text-soft underline decoration-line underline-offset-2 hover:text-text hover:decoration-dim" onClick={onClick}>{children}</button>
);
