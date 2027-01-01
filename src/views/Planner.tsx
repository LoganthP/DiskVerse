import { CircleHelp, Folder, FolderOpen, ListChecks, Orbit, PackageOpen, ShieldAlert, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Line, List } from '../components/List';
import { Banner, Button, Check2, Dot, Empty, Failed, Link, Modal, Page, PathText, Presence, Segmented, Side, Skeleton, SkeletonRows, Stat } from '../components/ui';
import { LABEL, LEGEND } from '../lib/colors';
import { ago, bytes, count, fileDate, itemsText, key, outermost, plural, sizeOf, unitStep } from '../lib/format';
import { useLoad, useQuery, useSticky } from '../lib/hooks';
import { Inspector, Rows, Title, trustNote } from '../components/Inspector';
import { absolute, addToCleanup, attempt, go, openReview, reveal, showInUniverse, toast, useMetric, useSnapshot, useStore } from '../lib/store';
import { call } from '../lib/transport';
import type { Candidate, Category, Managed, Planner as PlannerData, Path, QueueItem, ReasonKind, Tally } from '../lib/types';
import { Actions, AddIcon, NoScan, togglePaths } from './common';

export const REASON: Record<ReasonKind, string> = {
  duplicate: 'Verified duplicates', large: 'Large files', old: 'Old files', archive: 'Archives', media: 'Large media', repeatedDownload: 'Repeated downloads', temporary: 'Your temporary folders',
};

/** For ordering by age: files without a trustworthy date come last. */
const since = (c: Candidate) => (c.dates.trust === 'unreliable' ? Infinity : c.dates.since);
const DUPLICATE = { redundant: 'Verified copy, another one stays', kept: 'Has verified copies, this one is kept', unique: 'No identical copy found', notChecked: 'Not checked for duplicates' };

export function Planner() {
  const snap = useSnapshot();
  const metric = useMetric();
  const { plannerFocus, volumes, boot } = useStore();
  const trash = boot?.trash ?? 'Trash';
  const vol = volumes.find((v) => v.id === snap?.volume?.id);
  const [tab, setTab] = useSticky<'find' | 'managed' | 'queue' | 'done'>('planner.tab', 'find');
  const { data, error } = useQuery('planner', snap ? { snapshot: snap.id } : null);
  const queue = useQuery('queue', snap ? { snapshot: snap.id } : null);
  const [shown, setShown] = useState<Path | null>(null);
  useEffect(() => {
    if (!plannerFocus) return;
    setTab('queue');
    setShown(plannerFocus.length ? plannerFocus : null);
    useStore.setState({ plannerFocus: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannerFocus]);
  if (!snap) return <NoScan />;
  const waiting = queue.data ?? [];
  const once = outermost(waiting);
  return (
    <Page title="Smart Cleanup Planner" note="Candidates to look at, never a verdict" actions={
      <Segmented label="Planner section" value={tab} onChange={setTab} options={[{ id: 'find', label: 'Opportunities' }, { id: 'managed', label: `Other programs (${data?.managed.length ?? 0})` }, { id: 'queue', label: `In review (${waiting.length})` }, { id: 'done', label: 'Completed' }]} />
    }>
      {error ? <Failed message={error} /> : !data ? <><Skeleton className="h-[104px] shrink-0" /><div className="glass flex min-h-0 flex-1 p-3"><SkeletonRows rows={14} height={44} /></div></> : (
        <>
          {vol?.bin && !vol.bin.available && <Banner tone="warn">{vol.label} ({vol.mount}) has no {trash}, so DiskVerse will not move files from it. You can still use this list to find them and decide in the file manager.</Banner>}
          <section className="glass shrink-0 px-4 py-2.5" data-testid="planner-totals" aria-label="Cleanup impact">
            <div className="grid grid-cols-5 gap-4">
              <Stat label="Confirmed" value={bytes(sizeOf(data.confirmed, metric))} sub={data.duplicatesChecked ? `${plural(data.confirmed.count, 'extra copy', 'extra copies')}, byte verified` : <Link onClick={() => go('duplicates')}>Search for duplicates first</Link>} />
              <Stat label="Possible, you decide" value={bytes(sizeOf(data.review, metric))} sub={plural(data.review.count, 'file')} />
              <Stat label="In review" value={bytes(once.reduce((a, q) => a + sizeOf(q, metric), 0))} sub={waiting.length ? itemsText(waiting.filter((q) => !q.isDir).length, waiting.filter((q) => q.isDir).length) : 'Nothing yet'} />
              <Stat label="Kept by other programs" value={bytes(data.managed.reduce((a, m) => a + sizeOf(m, metric), 0))} sub={data.managed.length ? <Link onClick={() => setTab('managed')}>How to shrink it safely</Link> : 'Nothing large found'} />
              <Stat label="Left alone" value={count(data.protectedSkipped)} sub="Protected files that matched" />
            </div>
            <Impact data={data} />
          </section>
          {tab === 'find' && <Opportunities all={data.candidates} total={data.totalCandidates} heavy={data.heavyFolders} />}
          {tab === 'managed' && <ManagedList items={data.managed} />}
          {tab === 'queue' && <Queue items={waiting} at={shown} onAt={setShown} />}
          {tab === 'done' && <CleanupLog />}
        </>
      )}
    </Page>
  );
}

/** Every candidate once, under its strongest reason. Only verified copies are filled solid. */
function Impact({ data }: { data: PlannerData }) {
  const metric = useMetric();
  const kinds = (Object.entries(data.impact) as [ReasonKind, Tally][]).map(([k, t]) => ({ k, n: sizeOf(t, metric), files: t.count })).filter((x) => x.n > 0).sort((a, b) => Number(b.k === 'duplicate') - Number(a.k === 'duplicate') || b.n - a.n);
  const all = kinds.reduce((a, x) => a + x.n, 0);
  if (!all) return null;
  const shade = (i: number) => `color-mix(in srgb, var(--dim) ${Math.max(28, 82 - i * 16)}%, transparent)`;
  return (
    <div className="mt-2.5">
      <div className="flex h-[10px] gap-[2px] overflow-hidden rounded-[4px]" aria-hidden>{kinds.map((x, i) => <span key={x.k} title={`${REASON[x.k]}: ${bytes(x.n)}`} className="basis-0" style={{ flexGrow: x.n, minWidth: 3, background: x.k === 'duplicate' ? 'var(--solid)' : shade(i) }} />)}</div>
      <ul className="num mt-1.5 flex flex-wrap gap-x-5 gap-y-0.5 text-soft" aria-label="Candidates by strongest reason">{kinds.map((x, i) => <li key={x.k} className="flex items-center gap-1.5"><i className="size-[9px] rounded-[3px]" style={{ background: x.k === 'duplicate' ? 'var(--solid)' : shade(i) }} />{REASON[x.k]} <span className="text-text">{bytes(x.n)}</span></li>)}</ul>
    </div>
  );
}

function ManagedList({ items }: { items: Managed[] }) {
  const metric = useMetric();
  if (!items.length) return <section className="glass"><Empty title="Nothing large belongs to other programs">DiskVerse looks for phone backups, virtual disks, package caches and similar storage of 100 MB or more.</Empty></section>;
  return (
    <div className="scroll grid min-h-0 flex-1 content-start gap-1.5" data-testid="managed-list">
      <p className="px-1 text-soft">Each of these is one unit made of many files. Deleting parts by hand can break it, so none of them are cleanup candidates.</p>
      {items.map((m) => (
        <article key={key(m.path)} className="glass flex items-center gap-4 px-4 py-2.5">
          <PackageOpen size={17} className="shrink-0 text-soft" />
          <div className="min-w-0 flex-1"><h2 className="font-semibold">{m.name}</h2><p className="text-soft">{m.advice}</p><PathText path={m.path} className="text-dim" /></div>
          <div className="num shrink-0 text-right"><div className="text-[15px] font-semibold">{bytes(sizeOf(m, metric))}</div><div className="text-dim">{plural(m.files, 'file')}</div></div>
          <span className="flex shrink-0"><Button kind="ghost" icon={<Orbit size={14} />} aria-label={`Show ${m.name} on the map`} onClick={() => showInUniverse(m.path, true)} /><Button kind="ghost" icon={<FolderOpen size={14} />} aria-label={`Show ${m.name} in the file manager`} onClick={() => reveal(m.path)} /></span>
        </article>
      ))}
    </div>
  );
}

function Opportunities({ all, total, heavy }: { all: Candidate[]; total: number; heavy: { path: string[]; ownAllocated: number; files: number }[] }) {
  const metric = useMetric();
  const [kind, setKind] = useSticky<ReasonKind | ''>('planner.kind', '');
  const [cat, setCat] = useSticky<Category | ''>('planner.cat', '');
  const [where, setWhere] = useState('');
  const [min, setMin] = useState(0);
  const [sort, setSort] = useSticky<'score' | 'size' | 'age'>('planner.sort', 'score');
  const [picked, setPicked] = useState(new Set<string>());
  const [open, setOpen] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const rows = useMemo(() => all
    .filter((c) => (!kind || c.reasons.some((r) => r.kind === kind)) && (!cat || c.cat === cat) && sizeOf(c, metric) >= min && key(c.path).toLowerCase().includes(where.toLowerCase()))
    .sort((a, b) => (sort === 'score' ? b.score.total - a.score.total || b.allocated - a.allocated : sort === 'size' ? sizeOf(b, metric) - sizeOf(a, metric) : since(a) - since(b))),
  [all, kind, cat, where, min, sort, metric]);
  // The evidence of the first candidate shows until another one is opened.
  const seen = rows.find((c) => key(c.path) === open) ?? rows[0] ?? null;
  const chosen = all.filter((c) => picked.has(key(c.path)));
  const mb = unitStep() ** 2;
  const pick = (cs: Candidate[], on: boolean) => setPicked((s) => togglePaths(s, cs.map((c) => c.path), on));
  if (!all.length) return <section className="glass"><Empty icon={<Sparkles size={30} strokeWidth={1.4} />} title="No candidates">Nothing in this scan passes your cleanup thresholds. You can lower them in Settings.</Empty></section>;
  const allOn = rows.length > 0 && rows.every((r) => picked.has(key(r.path)));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <select className="field" aria-label="Reason" value={kind} onChange={(e) => setKind(e.target.value as ReasonKind)}><option value="">Every reason</option>{Object.entries(REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="field" aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value as Category)}><option value="">All categories</option>{LEGEND.map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}</select>
        <select className="field" aria-label="Minimum size" value={min} onChange={(e) => setMin(Number(e.target.value))}>{[0, 100, 500, 1024].map((m) => <option key={m} value={m * mb}>{m ? `From ${bytes(m * mb)}` : 'Any size'}</option>)}</select>
        <input className="field w-[180px]" value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Location contains" aria-label="Location contains" />
        <select className="field" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as 'score')}><option value="score">Highest score</option><option value="size">Most space</option><option value="age">Oldest first</option></select>
        <Button kind="ghost" icon={<CircleHelp size={15} />} onClick={() => setHelp(true)}>How scoring works</Button>
        <span className="num ml-auto text-dim">{total > all.length ? `Top ${count(all.length)} of ${count(total)}` : ''}</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <section className="glass flex max-h-full min-w-0 flex-1 flex-col self-start p-2" data-testid="candidates">
          <div className="flex items-center gap-3 px-2.5 py-1 text-dim"><Check2 on={allOn || (chosen.length > 0 && 'mixed')} onChange={() => pick(rows, !allOn)} label="Select all shown" /><span className="w-[38px]">Score</span><span className="flex-1">Candidate</span><span>Size</span><span className="w-[60px]" /></div>
          {!rows.length ? <Empty title="No candidate matches">Clear a filter to see more.</Empty> : (
            <List fit items={rows} height={62} label="Cleanup candidates" render={(c) => (
              <Line tabIndex={0} aria-selected={seen === c} className="row h-[61px] cursor-default gap-3 px-2.5" onClick={() => setOpen(key(c.path))} onKeyDown={(e) => e.key === 'Enter' && setOpen(key(c.path))}>
                <Check2 on={picked.has(key(c.path))} onChange={() => pick([c], !picked.has(key(c.path)))} label={`Select ${c.name}`} />
                <span className="num w-[38px] text-[15px] font-semibold">{c.score.total}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><Dot cat={c.cat} /><span className="truncate font-medium" title={c.name}>{c.name}</span>{c.level === 'caution' && <ShieldAlert size={13} className="shrink-0 text-warn" aria-label="Needs care" />}{c.queued && <span className="shrink-0 text-dim">In review</span>}</div>
                  <PathText path={c.path.slice(0, -1)} className="text-[12px] text-dim" />
                  <div className="truncate text-soft" title={c.reasons.map((r) => r.text).join('. ')}>{c.confirmed ? 'Confirmed: ' : ''}{c.reasons.map((r) => r.text).join('. ')}</div>
                </div>
                <span className="num font-medium">{bytes(sizeOf(c, metric))}</span>
                <Actions path={c.path} />
              </Line>
            )} />
          )}
        </section>
        <Side id="why" fit width={300} min={260} max={460} label="Why this file" testid="evidence"><div className="scroll min-h-0 flex-initial p-4"><Why c={seen} heavy={heavy} /></div></Side>
      </div>
      <Banner action={<>
        <Button icon={AddIcon} disabled={!chosen.length} onClick={() => addToCleanup(chosen.map((c) => c.path), 'planner').then(() => setPicked(new Set()))}>Add to review</Button>
        <Button kind="solid" disabled={!chosen.length} onClick={() => useStore.setState({ cleanup: chosen.map((c) => c.path) })}>Review {chosen.length || ''} now</Button>
      </>}>{chosen.length ? `${plural(chosen.length, 'file')} selected, ${bytes(chosen.reduce((a, c) => a + sizeOf(c, metric), 0))}` : 'Large, old or archived does not mean unneeded. Look before you select.'}</Banner>
      <Presence>{help && (
        <Modal title="How scoring works" width={520} onClose={() => setHelp(false)}>
          <p className="text-soft">The score orders the list. It does not say a file is safe to remove.</p>
          <dl className="mt-3 grid gap-3">
            {[['Up to 50 for size', 'Grows with space on disk and reaches 50 at 10 GB. Ten times larger adds roughly the same amount each time.'], ['Up to 30 for evidence', 'Byte-verified duplicate 30, folder you marked temporary 20, same-size repeated download 15, anything else 5.'], ['Up to 20 for age', 'Reaches 20 when a file has not changed on this disk for two years. Placeholder dates such as 1980 count as 0.'], ['Minus 15 for care', 'Application data and program files. Phone backups, virtual disks and similar units are not listed at all.']].map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="text-soft">{d}</dd></div>)}
          </dl>
        </Modal>
      )}</Presence>
    </>
  );
}

function Why({ c, heavy }: { c: Candidate | null; heavy: { path: string[]; ownAllocated: number; files: number }[] }) {
  const metric = useMetric();
  if (!c) {
    return (
      <div>
        <p className="text-soft">Choose a candidate to see the evidence behind it.</p>
        {!!heavy.length && <>
          <h3 className="mt-4 mb-1 font-semibold">Heaviest single folders</h3>
          {heavy.slice(0, 8).map((h) => (
            <button key={key(h.path)} type="button" className="row -mx-2 h-[42px] w-[calc(100%+16px)] gap-2 px-2 text-left" title={h.path.join(' / ')} onClick={() => showInUniverse(h.path, true)}>
              <span className="min-w-0 flex-1"><span className="block truncate">{h.path.at(-1) ?? 'Top level'}</span><span className="num block truncate text-dim">{plural(h.files, 'file')} directly inside</span></span><span className="num text-soft">{bytes(h.ownAllocated)}</span>
            </button>
          ))}
        </>}
      </div>
    );
  }
  const parts: [string, number, number][] = [['Size', c.score.size, 50], ['Evidence', c.score.evidence, 30], ['Age', c.score.age, 20]];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
      <Title name={c.name} location={absolute(c.path)} />
      <div className="num text-[25px] leading-none font-semibold tracking-tight">{bytes(sizeOf(c, metric))}</div>
      <div className="flex flex-wrap gap-1.5">
        <Button icon={AddIcon} aria-pressed={c.queued || undefined} onClick={() => (c.queued ? openReview(c.path) : addToCleanup([c.path], 'planner'))}>{c.queued ? 'Already added' : 'Add to review'}</Button>
        <Button icon={<Orbit size={14} />} onClick={() => showInUniverse(c.path, false)}>Show on map</Button>
        {c.group && <Button onClick={() => { useStore.setState({ dupGroup: c.group }); go('duplicates'); }}>See all copies</Button>}
      </div>
      <Rows rows={[
        ['File size', bytes(c.logical)], ['Space on disk', bytes(c.allocated)], ['Category', LABEL[c.cat]],
        ['Modified', fileDate(c.modified)], ['Date can be trusted', c.dates.trust === 'reliable' ? 'Yes' : c.dates.trust === 'carriedOver' ? 'Only since it arrived here' : 'No'],
        ['Duplicates', DUPLICATE[c.duplicate]], ['Safety', c.level === 'caution' ? 'Needs care' : 'No warning'],
      ]} />
      {trustNote(c.dates) && <p className="text-soft">{trustNote(c.dates)}</p>}
      <ul className="grid gap-2">{c.reasons.map((r) => <li key={r.kind} className="border-l-2 border-line pl-3"><span className="font-medium">{REASON[r.kind]}</span><span className="wrap block text-soft">{r.text}</span></li>)}</ul>
      <div className="grid gap-1.5">
        <div className="flex justify-between font-semibold"><span>Score</span><span className="num">{c.score.total}</span></div>
        {parts.map(([l, v, m]) => <div key={l} className="grid grid-cols-[62px_1fr_44px] items-center gap-2 text-soft"><span>{l}</span><span className="h-[5px] rounded-full bg-raised"><span className="block h-full rounded-full bg-solid" style={{ width: `${(v / m) * 100}%` }} /></span><span className="num text-right">{v}/{m}</span></div>)}
        {c.score.caution > 0 && <div className="flex justify-between text-soft"><span>Needs care</span><span className="num">−{c.score.caution}</span></div>}
      </div>
      {c.levelReason && <p className="flex gap-2 text-soft"><ShieldAlert size={15} className="mt-0.5 shrink-0 text-warn" />{c.levelReason}</p>}
    </div>
  );
}

function Queue({ items, at, onAt }: { items: QueueItem[]; at: Path | null; onAt: (p: Path | null) => void }) {
  const metric = useMetric();
  const snap = useSnapshot();
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  const [off, setOff] = useState(new Set<string>());
  const on = items.filter((i) => !off.has(key(i.path)));
  const once = outermost(on);
  // An item inside a waiting folder is found through that folder.
  const row = at ? items.findIndex((i) => at.length >= i.path.length && i.path.every((x, n) => x === at[n])) : -1;
  const open = row < 0 ? null : items[row].path;
  const remove = (list: QueueItem[]) => attempt(async () => {
    await call('queueRemove', { snapshot: snap!.id, paths: list.map((i) => i.path) });
    useStore.setState((s) => ({ revision: s.revision + 1 }));
    toast('info', list.length === 1 ? `“${list[0].path.at(-1)}” is off the list. Nothing was moved.` : `${plural(list.length, 'item')} off the list. Nothing was moved.`, {
      label: 'Undo', run: async () => { await attempt(() => call('queueAdd', { snapshot: snap!.id, paths: list.map((i) => i.path), source: 'manual' })); useStore.setState((s) => ({ revision: s.revision + 1 })); },
    });
  });
  if (!items.length) return <Empty icon={<ListChecks size={30} strokeWidth={1.4} />} title="Nothing in review">Add files or folders from the map, Large Files, the opportunities or Duplicate Finder. They wait here, untouched, until you decide.</Empty>;
  return (
    <>
      <div className="flex min-h-0 flex-1">
        <section className="glass flex max-h-full min-w-0 flex-1 flex-col self-start p-2" data-testid="cleanup-queue">
          <List fit items={items} height={40} label="Items in review" scrollTo={row < 0 ? undefined : row} render={(i) => {
            const k = key(i.path);
            return (
              <Line tabIndex={0} aria-selected={!!open && key(open) === k} className="row h-[39px] cursor-default gap-3 px-2.5" onClick={() => onAt(open && key(open) === k ? null : i.path)} onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter') onAt(i.path); if (e.key === 'Delete') remove([i]); }}>
                <Check2 on={!off.has(k)} onChange={() => setOff((s) => togglePaths(s, [i.path], !s.has(k)))} label={`Include ${i.path.at(-1)}`} />
                {i.isDir ? <Folder size={14} className="-mx-0.5 shrink-0 text-soft" aria-label="Folder" /> : <Dot cat={i.cat} />}
                <span className="min-w-0 flex-1 truncate" title={i.path.join(' / ')}><span className="font-medium">{i.path.at(-1)}</span><span className="text-dim">  {i.path.slice(0, -1).join(' / ')}</span></span>
                {i.isDir && <span className="num shrink-0 text-dim">{plural(i.files, 'file')}</span>}
                {i.level === 'caution' && <ShieldAlert size={13} className="shrink-0 text-warn" aria-label={`Needs care. ${i.levelReason ?? ''}`} />}
                <span className="shrink-0 text-dim">Added {ago(i.added)}</span><span className="num w-[80px] shrink-0 text-right">{bytes(sizeOf(i, metric))}</span><Actions path={i.path} isDir={i.isDir} />
                <Button kind="ghost" icon={<X size={14} />} aria-label={`Remove ${i.path.at(-1)} from review`} title="Take it off the list. Nothing is moved" onClick={(e) => { e.stopPropagation(); remove([i]); }} />
              </Line>
            );
          }} />
        </section>
        <Inspector at={open} onClose={() => onAt(null)} />
      </div>
      <Banner action={<><Button onClick={() => remove(items)}>Clear list</Button><Button kind="danger" icon={<Trash2 size={14} />} disabled={!on.length} onClick={() => useStore.setState({ cleanup: on.map((i) => i.path) })}>Move {count(on.length)} to {bin}</Button></>}>
        {itemsText(on.filter((i) => !i.isDir).length, on.filter((i) => i.isDir).length)}, {bytes(once.reduce((a, i) => a + sizeOf(i, metric), 0))}{once.length < on.length ? ', items inside a listed folder counted once' : ''}. Each item is checked on disk before you confirm.
      </Banner>
    </>
  );
}

const OP = { running: 'Running', done: 'Completed', partial: 'Partly completed', failed: 'Nothing moved', interrupted: 'Interrupted' };
export function CleanupLog() {
  const revision = useStore((s) => s.revision);
  const trash = useStore((s) => s.boot?.trash);
  const { data, error } = useLoad(() => call('cleanupHistory'), [revision]);
  const [open, setOpen] = useState<number | null>(null);
  const items = useLoad(() => (open ? call('cleanupItems', { op: open }) : null), [open]);
  if (error) return <Failed message={error} />;
  if (!data) return <Skeleton className="flex-1" />;
  if (!data.length) return <Empty title="No cleanups yet">Every cleanup is recorded here with the result for each item.</Empty>;
  return (
    <div className="scroll grid min-h-0 flex-1 content-start gap-1.5" data-testid="cleanup-log">
      {data.map((o) => (
        <div key={o.id} className="glass">
          <button type="button" aria-expanded={open === o.id} className="flex w-full items-center gap-4 px-4 py-2.5 text-left" onClick={() => setOpen(open === o.id ? null : o.id)}>
            <span className="w-[150px] font-medium">{ago(o.started)}</span><span className="w-[130px]">{OP[o.status]}</span>
            <span className="num flex-1 truncate text-soft">{count(o.moved)} of {plural(o.selected, 'item')} moved to {trash}{o.files > o.moved ? ` with ${plural(o.files, 'file')}` : ''}{o.failed ? `, ${o.failed} failed` : ''}, {o.root}</span><span className="num font-medium">{bytes(o.logical)}</span>
          </button>
          {open === o.id && (
            <ul className="scroll max-h-[260px] border-t border-line px-4 py-2">
              <li className="pb-1 text-dim">{o.moved > 0 ? `Expected to free ${bytes(o.allocated)} once the ${trash} is emptied.` : 'Nothing was moved or deleted.'}{o.freeBefore !== null && o.freeAfter !== null && ` Free space before ${bytes(o.freeBefore)}, after ${bytes(o.freeAfter)}.`}</li>
              {items.data?.map((i) => <li key={key(i.path)} className="flex gap-3 py-1"><span className="w-[62px] shrink-0 text-soft">{i.moved ? 'Moved' : 'Failed'}</span><span className="selectable min-w-0 flex-1 break-all">{key(i.path)}{i.isDir && <span className="text-dim"> (folder, {plural(i.files, 'file')})</span>}{i.error && <span className="block text-soft">{i.error}</span>}</span><span className="num">{bytes(i.logical)}</span></li>)}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
