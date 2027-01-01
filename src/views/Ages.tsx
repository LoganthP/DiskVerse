import { useMemo, useState } from 'react';
import { List } from '../components/List';
import { Button, Dot, Empty, Failed, PathText, Skeleton, SkeletonRows } from '../components/ui';
import { CATS, LABEL, LEGEND, palette } from '../lib/colors';
import { bytes, count, date, percent, plural, sizeOf } from '../lib/format';
import { useQuery, useSticky, useTheme } from '../lib/hooks';
import { locate, useMetric, useStore } from '../lib/store';
import type { AgeSpan, Category, Snapshot } from '../lib/types';
import { Actions } from './common';

type Range = 'all' | '10y' | '3y' | '1y' | 'own';
const month = (d = new Date()) => (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth();
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const yearOf = (m: number) => 1970 + Math.floor(m / 12);
const inMonth = (m: number) => ((m % 12) + 12) % 12;
const field = (m: number) => `${yearOf(m)}-${String(inMonth(m) + 1).padStart(2, '0')}`;
const parse = (v: string) => { const [y, m] = v.split('-').map(Number); return y > 1969 && m ? (y - 1970) * 12 + m - 1 : null; };

/** Groups months so that the chart has at most about thirty columns. Every column is a whole period. */
export function columns(from: number, to: number): { from: number; to: number; label: string; long: string }[] {
  const n = to - from + 1;
  const step = n <= 30 ? 1 : n <= 90 ? 3 : n <= 360 ? 12 : 60;
  const out = [];
  for (let m = Math.floor(from / step) * step; m <= to; m += step) {
    const y = yearOf(m);
    const label = step === 1 ? (inMonth(m) === 0 || m === from ? `${SHORT[inMonth(m)]} ${y}` : SHORT[inMonth(m)]) : step === 3 ? `${SHORT[inMonth(m)]} ${String(y).slice(2)}` : step === 12 ? String(y) : `${y}s`;
    const long = step === 1 ? `${SHORT[inMonth(m)]} ${y}` : step === 3 ? `${SHORT[inMonth(m)]} to ${SHORT[inMonth(m + 2)]} ${y}` : step === 12 ? String(y) : `${y} to ${y + 4}`;
    out.push({ from: m, to: m + step - 1, label, long });
  }
  return out;
}

export function Ages({ snap }: { snap: Snapshot }) {
  const metric = useMetric();
  const colors = palette(useTheme());
  const [cat, setCat] = useSticky<Category | ''>('age.cat', '');
  const [range, setRange] = useSticky<Range>('age.range', 'all');
  const [own, setOwn] = useSticky<[number, number]>('age.own', [month() - 23, month()]);
  const [picked, setPicked] = useState<{ span: AgeSpan; title: string } | null>(null);
  const cats = cat ? [cat] : [];
  const q = useQuery('ages', { snapshot: snap.id, path: [], cats }, true);
  const d = q.data;
  const now = month();
  const [from, to] = useMemo<[number, number]>(() => {
    if (range === 'own') return own;
    const last = Math.max(now, d?.months.at(-1)?.month ?? now);
    const first = d?.months[0]?.month ?? now - 11;
    return [range === '1y' ? now - 11 : range === '3y' ? now - 35 : range === '10y' ? now - 119 : Math.min(first, now - 11), last];
  }, [range, own, d, now]);
  const cols = useMemo(() => columns(from, to).map((c) => {
    const inside = (d?.months ?? []).filter((m) => m.month >= c.from && m.month <= c.to);
    const by = CATS.map((_, i) => inside.reduce((a, m) => a + m[metric][i], 0));
    return { ...c, by, size: by.reduce((a, n) => a + n, 0), files: inside.reduce((a, m) => a + m.total.count, 0) };
  }), [d, from, to, metric]);
  const top = Math.max(1, ...cols.map((c) => c.size));
  const shown = cols.reduce((a, c) => a + c.size, 0);
  const all = d ? d.months.reduce((a, m) => a + sizeOf(m.total, metric), 0) : 0;
  const used = LEGEND.filter((c) => cols.some((x) => x.by[CATS.indexOf(c)] > 0));
  const files = useQuery('ageFiles', picked ? { snapshot: snap.id, path: [], cats, span: picked.span, metric, limit: 500 } : null);
  const change = <T,>(f: (v: T) => void) => (v: T) => { setPicked(null); f(v); };
  if (q.error) return <section className="glass"><Failed message={q.error} /></section>;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-testid="age-explorer">
      <div className="flex flex-wrap items-center gap-2">
        <select className="field" aria-label="Category" value={cat} onChange={(e) => change(setCat)(e.target.value as Category)}><option value="">All categories</option>{LEGEND.map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}</select>
        <select className="field" aria-label="Period" value={range} onChange={(e) => change(setRange)(e.target.value as Range)}>
          <option value="all">All years</option><option value="10y">Last 10 years</option><option value="3y">Last 3 years</option><option value="1y">Last 12 months</option><option value="own">Own period</option>
        </select>
        {range === 'own' && <>
          <input type="month" className="field num" aria-label="From month" value={field(own[0])} max={field(own[1])} onChange={(e) => { const m = parse(e.target.value); if (m !== null && m <= own[1]) change(setOwn)([m, own[1]]); }} />
          <span className="text-dim">to</span>
          <input type="month" className="field num" aria-label="To month" value={field(own[1])} min={field(own[0])} onChange={(e) => { const m = parse(e.target.value); if (m !== null && m >= own[0]) change(setOwn)([own[0], m]); }} />
        </>}
        {!!d?.undated.count && <Button aria-pressed={picked?.span.kind === 'undated'} title="Dates that are missing, impossible, or placeholders such as 1980" onClick={() => setPicked(picked?.span.kind === 'undated' ? null : { span: { kind: 'undated' }, title: 'Files without a reliable date' })}>{plural(d.undated.count, 'file')} without a reliable date</Button>}
        <span className="num ml-auto text-dim">{d && `${bytes(shown)} in this period${all ? `, ${percent(shown, all)} of all dated files` : ''}`}</span>
      </div>
      <section className="glass card shrink-0" aria-label="When files last changed">
        {!d ? <Skeleton className="h-[210px]" /> : !d.months.length ? <div className="h-[160px]"><Empty title="No dated files">{cat ? `No ${LABEL[cat].toLowerCase()} of ${bytes(d.threshold)} or more with a reliable date.` : `The scan has no files of ${bytes(d.threshold)} or more with a reliable date.`}</Empty></div> : (
          <>
            <div className="relative h-[190px] pl-[62px]">
              {[1, 0.5].map((t) => <div key={t} className="pointer-events-none absolute right-0 left-0 border-t border-line" style={{ top: `${(1 - t) * 168}px` }} aria-hidden><span className="num absolute -top-[9px] left-0 bg-transparent pr-2 text-[11px] text-dim">{bytes(top * t)}</span></div>)}
              <div className="flex h-full gap-[3px]" role="group" aria-label="Periods">
                {cols.map((c, i) => {
                  const on = picked?.span.kind === 'months' && picked.span.from === c.from;
                  const label = c.size ? `${c.long}: ${bytes(c.size)} in ${plural(c.files, 'file')}` : `${c.long}: nothing`;
                  const every = Math.ceil(cols.length / 16);
                  return (
                    <button key={c.from} type="button" aria-pressed={on} aria-label={label} disabled={!c.size} data-files={c.files}
                      title={`${label}${c.size ? `\n${LEGEND.filter((k) => c.by[CATS.indexOf(k)] > 0).map((k) => `${LABEL[k]} ${bytes(c.by[CATS.indexOf(k)])}`).join('\n')}` : ''}`}
                      onClick={() => setPicked(on ? null : { span: { kind: 'months', from: c.from, to: c.to }, title: `Last changed in ${c.long}` })}
                      className="group flex h-full min-w-0 flex-1 flex-col justify-end">
                      <span className="flex h-[168px] w-full flex-col justify-end">
                        <span className={`flex w-full flex-col-reverse gap-px overflow-hidden rounded-t-[4px] ${picked && !on ? 'opacity-45' : ''} group-hover:opacity-100`} style={{ height: `${(c.size / top) * 100}%`, minHeight: c.size ? 3 : 0 }}>
                          {LEGEND.map((k) => { const n = c.by[CATS.indexOf(k)]; return n > 0 && <span key={k} style={{ flexGrow: n, flexBasis: 0, background: colors[k] }} />; })}
                        </span>
                      </span>
                      <span className={`h-[22px] overflow-visible pt-1 text-center text-[11px] whitespace-nowrap ${on ? 'font-semibold text-text' : 'text-dim'}`}>{i % every === 0 || on ? c.label : ''}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-soft" aria-label="Kinds">{used.map((c) => <li key={c} className="flex items-center gap-1.5"><Dot cat={c} />{LABEL[c]}</li>)}</ul>
            <p className="mt-1.5 text-dim">By last change on this disk, for files of {bytes(d.threshold)} or more.{d.carriedOver.count > 0 && ` ${plural(d.carriedOver.count, 'file')} came here with an older date and count from the day they arrived.`} Old does not mean unneeded.</p>
          </>
        )}
      </section>
      {picked && (
        <section className="glass flex min-h-[150px] flex-initial flex-col p-2" data-testid="age-files" aria-label={picked.title}>
          <div className="flex items-baseline gap-2 px-2.5 pt-1 pb-1.5"><h2 className="font-semibold">{picked.title}</h2><span className="num text-dim">{files.data && `${plural(files.data.total.count, 'file')}, ${bytes(sizeOf(files.data.total, metric))}${files.data.total.count > files.data.items.length ? `, the largest ${count(files.data.items.length)} are listed` : ''}`}</span>
            <span className="ml-auto"><Button onClick={() => { useStore.setState({ tint: 'age', mode: 'treemap', cats, view: 'universe' }); }}>Colour the map by age</Button></span></div>
          {files.error ? <Failed message={files.error} /> : !files.data ? <SkeletonRows rows={5} /> : (
            <List fit items={files.data.items} height={34} label="Files of this period" render={(f) => (
              <div role="option" tabIndex={0} aria-selected={false} className="row h-[33px] cursor-default gap-3 px-2.5" onDoubleClick={() => locate(f.path)} onKeyDown={(e) => e.key === 'Enter' && locate(f.path)}>
                <span className="flex min-w-0 flex-1 items-center gap-2"><Dot cat={f.cat} /><span className="truncate font-medium" title={f.name}>{f.name}</span></span>
                <PathText path={f.path.slice(0, -1)} className="w-[36%] text-dim" />
                <span className="num w-[150px] truncate text-soft" title={f.trust === 'carriedOver' ? `The file itself says ${date(f.modified)}` : undefined}>{f.trust === 'unreliable' ? 'No reliable date' : f.trust === 'carriedOver' ? `Here since ${date(f.since)}` : date(f.since)}</span>
                <span className="num w-[84px] text-right font-medium">{bytes(sizeOf(f, metric))}</span><Actions path={f.path} />
              </div>
            )} />
          )}
        </section>
      )}
    </div>
  );
}
