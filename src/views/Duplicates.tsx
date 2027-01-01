import { CopyCheck, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { List } from '../components/List';
import { Banner, Button, Check2, Empty, Failed, Page, SkeletonRows, Stat } from '../components/ui';
import { ago, bytes, count, duration, fileDate, key, plural, unitStep } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { addToCleanup, attempt, go, useSnapshot, useStore } from '../lib/store';
import { call } from '../lib/transport';
import type { DupGroup } from '../lib/types';
import { Actions, AddIcon, NoScan } from './common';

const extras = (g: DupGroup) => g.files.filter((f, i) => i !== g.keep && !f.trashed && f.level !== 'protected' && !f.managed);

export function Duplicates() {
  const snap = useSnapshot();
  const { settings, dup, dupGroup } = useStore();
  const [min, setMin] = useState(settings.dupMinSize);
  const [open, setOpen] = useState<number | null>(dupGroup);
  const [picked, setPicked] = useState(new Set<string>());
  const { data, error, loading } = useQuery('duplicates', snap ? { snapshot: snap.id } : null);
  const groups = useMemo(() => data?.groups.filter((g) => g.files.filter((f) => !f.trashed).length > 1) ?? [], [data]);
  useEffect(() => {
    if (dupGroup) useStore.setState({ dupGroup: null });
  }, [dupGroup]);
  const run0 = data?.run.id;
  useEffect(() => setPicked(new Set()), [run0, snap?.id]);
  useEffect(() => {
    setOpen((o) => (groups.some((g) => g.id === o) ? o : (groups[0]?.id ?? null)));
  }, [groups]);
  if (!snap) return <NoScan />;
  const start = () => attempt(async () => {
    await call('duplicatesStart', { snapshot: snap.id, path: [], options: { minSize: min, excludedExtensions: settings.dupExcludedExtensions, skipProtected: settings.dupSkipProtected } });
    useStore.setState({ dup: await call('duplicatesState') });
  });
  const mb = unitStep() ** 2;
  const run = (
    <>
      <select className="field" aria-label="Smallest file to compare" value={min} onChange={(e) => setMin(Number(e.target.value))}>
        {[...new Set([1, 64 * 1024, mb, 10 * mb, 100 * mb, settings.dupMinSize, min])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s <= 1 ? 'Files of any size' : `Files from ${bytes(s)}`}</option>)}
      </select>
      <Button kind={data ? undefined : 'solid'} icon={<CopyCheck size={14} />} disabled={!!dup?.active} onClick={start}>{data ? 'Search again' : 'Find duplicates'}</Button>
    </>
  );
  const at = groups.find((g) => g.id === open);
  const toggle = (g: DupGroup, on: boolean) => setPicked((s) => {
    const n = new Set(s);
    extras(g).forEach((f) => (on ? n.add(key(f.path)) : n.delete(key(f.path))));
    return n;
  });
  const every = groups.flatMap(extras);
  const chosen = groups.flatMap((g) => g.files).filter((f) => picked.has(key(f.path)));
  const st = data?.run.stats;
  return (
    <Page title="Duplicate Finder" note={data && `Checked ${ago(data.run.finished)}, files from ${bytes(data.run.options.minSize)}`} actions={run}>
      {error ? <Failed message={error} /> : loading && !data ? <div className="glass flex min-h-0 flex-1 p-3"><SkeletonRows rows={14} height={40} /></div> : !data ? (
        <Empty icon={<CopyCheck size={32} strokeWidth={1.4} />} title={dup?.active ? 'Search in progress' : 'Not searched yet'}>
          Files of equal size are compared by content hash, then byte by byte. Names never decide. Nothing is removed automatically.
        </Empty>
      ) : (
        <>
          <div className="glass grid grid-cols-4 gap-4 px-4 py-2.5">
            <Stat label="Potentially reclaimable" value={bytes(groups.reduce((a, g) => a + g.reclaimable, 0))} sub="Once the trash is emptied" />
            <Stat label="Verified groups" value={count(groups.length)} sub={plural(every.length, 'extra copy', 'extra copies')} />
            <Stat label="Compared" value={count(st!.considered)} sub={`${bytes(st!.bytesRead)} read in ${duration(st!.elapsedMs)}`} />
            <Stat label="Left out" value={count(st!.changed + st!.unreadable + st!.cloudSkipped + st!.hardlinksSkipped)} sub={`${st!.changed} changed, ${st!.unreadable} unreadable, ${st!.cloudSkipped} online only, ${st!.hardlinksSkipped} hard links`} />
          </div>
          {!groups.length ? <Empty icon={<ShieldCheck size={32} strokeWidth={1.4} />} title="No duplicates">Every compared file is unique.</Empty> : (
            <div className="flex min-h-0 flex-1 gap-2.5">
              <section className="glass flex w-[42%] flex-col p-2" aria-label="Duplicate groups">
                <div className="flex items-center gap-3 px-2.5 py-1.5 text-dim">
                  <Check2 on={every.length > 0 && every.every((f) => picked.has(key(f.path))) ? true : picked.size ? 'mixed' : false} onChange={() => groups.forEach((g) => toggle(g, picked.size === 0))} label="Select every extra copy" />
                  <span className="flex-1">Group</span><span>Reclaimable</span>
                </div>
                <List items={groups} height={46} label="Duplicate groups" scrollTo={groups.findIndex((g) => g.id === open)} render={(g) => {
                  const ex = extras(g);
                  const n = ex.filter((f) => picked.has(key(f.path))).length;
                  return (
                    <div role="option" tabIndex={0} aria-selected={open === g.id} className="row h-[45px] cursor-default gap-3 px-2.5" onClick={() => setOpen(g.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(g.id)}>
                      <Check2 on={n > 0 && (n === ex.length || 'mixed')} disabled={!ex.length} onChange={() => toggle(g, n === 0)} label={`Select extra copies of ${g.files[0].path.at(-1)}`} />
                      <div className="min-w-0 flex-1"><div className="truncate font-medium" title={g.files[g.keep].path.join(' / ')}>{g.files[g.keep].path.at(-1)}</div><div className="num text-dim">{g.files.filter((f) => !f.trashed).length} copies of {bytes(g.size)}</div></div>
                      <span className="num font-medium">{bytes(g.reclaimable)}</span>
                    </div>
                  );
                }} />
              </section>
              <section className="glass flex min-w-0 flex-1 flex-col p-3.5" aria-label="Copies in this group" data-testid="dup-detail">
                {at && (
                  <>
                    <h2 className="truncate text-[15px] font-semibold" title={at.files[at.keep].path.at(-1)}>{at.files[at.keep].path.at(-1)}</h2>
                    <p className="text-soft">Identical in all {bytes(at.size)}, verified byte for byte. <span className="selectable num text-dim" title={`BLAKE3 ${at.hash}`}>BLAKE3 {at.hash.slice(0, 16)}…</span></p>
                    <div className="scroll mt-3 grid flex-1 content-start gap-1.5">
                      {at.files.map((f, i) => {
                        const k = key(f.path);
                        const keep = i === at.keep;
                        const left = at.files.filter((x) => !x.trashed && !picked.has(key(x.path))).length;
                        return (
                          <div key={k} className={`flex items-center gap-3 rounded-[9px] border border-line px-3 py-2 ${f.trashed ? 'opacity-50' : ''}`}>
                            <Check2 on={picked.has(k)} disabled={f.trashed || f.level === 'protected' || !!f.managed || (!picked.has(k) && left <= 1)} label={`Select ${k}`}
                              onChange={() => setPicked((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; })} />
                            <div className="min-w-0 flex-1">
                              <div className="selectable font-medium wrap">{f.path.at(-1)}</div>
                              <div className="selectable text-dim wrap">{f.path.slice(0, -1).join(' / ') || 'Top level'}</div>
                              <div className="text-soft">Modified {fileDate(f.modified)}{f.trashed ? '. Moved to trash' : keep ? `. Suggested to keep: ${at.keepReason.toLowerCase()}` : ''}{f.managed ? `. Part of ${f.managed}, so it stays` : f.level !== 'normal' && f.levelReason ? `. ${f.levelReason}` : ''}</div>
                            </div>
                            {!f.trashed && <Actions path={f.path} />}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>
            </div>
          )}
          {groups.length > 0 && (
            <Banner action={<>
              <Button disabled={!chosen.length} icon={AddIcon} onClick={() => addToCleanup(chosen.map((f) => f.path), 'duplicates')}>Add to review</Button>
              <Button kind="solid" disabled={!chosen.length} onClick={() => useStore.setState({ cleanup: chosen.map((f) => f.path) })}>Review {chosen.length || ''} now</Button>
              <Button onClick={() => go('planner')}>Open planner</Button>
            </>}>
              {chosen.length ? `${plural(chosen.length, 'copy', 'copies')} selected, ${bytes(chosen.reduce((a, f) => a + f.allocated, 0))}. One copy of each group always stays.` : 'Tick a group to select its extra copies. One copy always stays.'}
            </Banner>
          )}
        </>
      )}
    </Page>
  );
}
