import { Copy, Eye, EyeOff, File, Folder, FolderOpen, FolderSearch, ListChecks, ListPlus, PackageOpen, ShieldAlert, ShieldCheck, SquareArrowOutUpRight, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { LABEL } from '../lib/colors';
import { bytes, count, datable, dateTime, extension, fileDateTime, key, parent, percent, plural, rootName, sizeOf } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { absolute, addToCleanup, copy, exclude, go, moveToBin, navigate, open, openReview, preview, reveal, showInUniverse, useMetric, useSnapshot, useStore } from '../lib/store';
import { ATTR, type Dates, type Inspection, type Path } from '../lib/types';
import { Banner, Button, CategoryBar, Dot, Failed, Side, Skeleton } from './ui';

const FLAGS: [number, string][] = [
  [ATTR.hidden, 'Hidden'], [ATTR.system, 'System'], [ATTR.readonly, 'Read-only'], [ATTR.sparse, 'Sparse'],
  [ATTR.compressed, 'Compressed'], [ATTR.encrypted, 'Encrypted'], [ATTR.cloud, 'Online only'], [ATTR.hardlink, 'Hard linked'],
  [ATTR.link, 'Link'], [ATTR.estimated, 'Estimated size on disk'],
];

export function Rows({ rows }: { rows: ([string, ReactNode] | false | null | undefined)[] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      {rows.filter((r) => !!r).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-dim">{k}</dt>
          <dd className="num selectable wrap min-w-0 text-right">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Name and full location, wrapped rather than cut, so nothing is hidden or pushed out of the panel. */
export function Title({ name, location, dir }: { name: string; location: string; dir?: boolean }) {
  const Icon = dir ? Folder : File;
  return (
    <div className="min-w-0">
      <div className="flex items-start gap-2 pr-6">
        <Icon size={17} className="mt-[3px] shrink-0 text-soft" />
        <h2 className="selectable wrap line-clamp-4 min-w-0 text-[15px] leading-snug font-semibold" title={name}>{name}</h2>
      </div>
      <p className="selectable wrap mt-1 line-clamp-5 text-[12px] text-dim" title={location}>{location}</p>
    </div>
  );
}

export function trustNote(d: Dates): string | null {
  if (d.trust === 'unreliable') return 'The modification date is a placeholder, so this file is never treated as old.';
  if (d.trust === 'carriedOver') return `Its date comes from somewhere else. It has been on this disk since ${dateTime(d.since)}.`;
  return null;
}

/** Describes one entry of the scan. Each page passes its own selection, so none shows another's. */
export function Inspector({ at, onClose }: { at: Path | null; onClose?: () => void }) {
  const snap = useSnapshot();
  const q = useQuery('inspect', snap && at ? { snapshot: snap.id, path: at } : null);
  if (!at) return null;
  return (
    <Side id="inspector" width={292} min={250} max={460} label="Inspector" testid="inspector">
      {onClose && <Button kind="ghost" icon={<X size={14} />} aria-label="Close details" className="!absolute top-2 right-2 z-10" onClick={onClose} />}
      {q.error ? <Failed message={q.error} /> : (
        <div className="scroll min-h-0 flex-1 p-4">
          {q.data ? <Details d={q.data} total={snap!} /> : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" role="status" aria-label="Loading details">
              <Title name={at.at(-1) ?? rootName(snap?.root ?? '')} location={absolute(at)} />
              <Skeleton className="h-7 w-2/3" /><Skeleton className="h-28" /><Skeleton className="h-16" /><Skeleton className="h-36" />
            </div>
          )}
        </div>
      )}
    </Side>
  );
}

/** What can be done with one file or folder, always in the same places. */
function ItemActions({ d }: { d: Inspection }) {
  const { item, queued } = d;
  const root = !item.path.length;
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  const openHere = useStore((s) => s.view === 'universe' && key(s.path) === key(item.path));
  const away = d.liveState === 'offline';
  const gone = d.liveState === 'missing';
  const safe = d.level === 'protected' ? `Protected from cleanup. ${d.levelReason ?? ''}` : away ? 'The drive is not connected' : gone ? 'No longer at this location' : null;
  const what = item.isDir ? 'this folder and everything in it' : 'this file';
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Actions" data-testid="item-actions">
      {item.isDir
        ? <Button icon={<FolderSearch size={14} />} disabled={openHere} title={openHere ? 'This folder is open on the map' : 'Open on the map'} onClick={() => (useStore.getState().view === 'universe' ? navigate(item.path) : showInUniverse(item.path, true))}>Explore</Button>
        : <Button icon={<Eye size={14} />} disabled={away || gone} title="Look inside without opening another program (Space)" onClick={() => preview(item.path)}>Preview</Button>}
      <Button icon={<SquareArrowOutUpRight size={14} />} disabled={away || gone} title={item.isDir ? 'Open in the file manager' : 'Open with its usual program'} onClick={() => open(item.path)}>Open</Button>
      <Button icon={<FolderOpen size={14} />} disabled={away || gone} title="Show in the file manager" onClick={() => reveal(item.path)}>Show</Button>
      <Button icon={<Copy size={14} />} title="Copy the full path" onClick={() => copy(absolute(item.path))}>Copy path</Button>
      {!root && <>
        <Button icon={<EyeOff size={14} />} title="Leave it out of future scans and suggestions. Nothing is moved" onClick={() => exclude(item.path)}>Skip</Button>
        {queued
          ? <Button icon={<ListChecks size={14} />} aria-pressed title={queued === 'self' ? 'Waiting in your review list. Click to see it there' : 'A folder around it is in your review list. Click to see it'} onClick={() => openReview(item.path)}>Already added</Button>
          : <Button icon={<ListPlus size={14} />} disabled={!!safe} title={safe ?? 'Put it on your review list to decide later. Nothing is moved'} onClick={() => addToCleanup([item.path], 'manual')}>Add to review</Button>}
        <Button kind="danger" className="col-span-2" icon={<Trash2 size={14} />} disabled={!!safe} title={safe ?? `Move ${what} to the ${bin}. You confirm it first`} onClick={() => moveToBin([item.path])}>Move to {bin}</Button>
      </>}
    </div>
  );
}

function Details({ d, total }: { d: Inspection; total: { allocated: number; logical: number } }) {
  const metric = useMetric();
  const { item } = d;
  const root = !item.path.length;
  const flags = FLAGS.filter(([b]) => item.attrs & b).map(([, t]) => t);
  const unread = item.attrs & ATTR.unread;
  const note = !item.isDir && trustNote(d.dates);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
      <Title name={root ? rootName(item.name) : item.name} location={d.location} dir={item.isDir} />
      {d.liveState === 'offline' && <Banner tone="warn">The drive is not connected. These numbers are from its scan.</Banner>}
      {d.liveState === 'missing' && <Banner tone="warn">No longer at this location. Scan again to refresh.</Banner>}
      {d.liveState === 'changed' && <Banner tone="warn">Changed since this scan. The numbers below are from the scan.</Banner>}
      {!!unread && <Banner tone="warn">This folder could not be read, so its size is unknown.</Banner>}
      {!!(item.attrs & ATTR.partial) && <Banner tone="warn">Some entries here could not be examined.</Banner>}

      <div className="flex items-baseline gap-2">
        <span className="num text-[25px] leading-none font-semibold tracking-[-0.025em]">{unread ? 'Unknown' : bytes(sizeOf(item, metric))}</span>
        {!root && !unread && <span className="num text-soft">{percent(sizeOf(item, metric), sizeOf(total, metric))} of the scan</span>}
      </div>

      <ItemActions d={d} />

      <Rows rows={item.isDir ? [
        ['File sizes', bytes(item.logical)],
        ['Space on disk', bytes(item.allocated)],
        ['Directly inside', `${plural(d.children?.folders ?? 0, 'folder')}, ${plural(d.children?.files ?? 0, 'file')}`],
        ['All files', count(item.files)],
        ['All folders', count(item.dirs)],
        datable(item.modified) && ['Newest file', dateTime(item.modified)],
        item.unread > 0 && ['Unreadable places', count(item.unread)],
      ] : [
        ['File size', bytes(item.logical)],
        ['Space on disk', bytes(item.allocated)],
        ['Type', extension(item.name) ? `.${extension(item.name)}` : 'No extension'],
        ['Category', <span key="c" className="inline-flex items-center gap-1.5"><Dot cat={item.cat} />{LABEL[item.cat]}</span>],
        ['Modified', fileDateTime(item.modified)],
        item.created > 0 && ['Created here', fileDateTime(item.created)],
        d.live && ['Last opened', fileDateTime(d.live.accessed)],
        flags.length > 0 && ['Attributes', flags.join(', ')],
      ]} />
      {note && <p className="text-soft">{note}</p>}

      {d.managed && (
        <div className="flex items-start gap-2 text-soft"><PackageOpen size={15} className="mt-px shrink-0" /><span><span className="font-medium text-text">{d.managed.name}. </span>{d.managed.advice}</span></div>
      )}
      {d.duplicate && (d.duplicate.state === 'verified' ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <span className="font-medium">{plural(d.duplicate.others?.length ?? 0, 'identical copy', 'identical copies')}, verified byte for byte</span>
          {d.duplicate.others?.slice(0, 3).map((o) => (
            <button key={o} type="button" title={o} className="wrap line-clamp-3 text-left text-soft underline decoration-line underline-offset-2 hover:text-text" onClick={() => showInUniverse(o.split('/'), false)}>{o}</button>
          ))}
          <Button className="justify-self-start" onClick={() => { useStore.setState({ dupGroup: d.duplicate!.group! }); go('duplicates'); }}>Open duplicate group</Button>
        </div>
      ) : (
        <p className="text-soft">{d.duplicate.state === 'unique' ? 'No identical copy was found in the last duplicate search.' : 'Not checked for duplicates yet.'}</p>
      ))}
      {d.level !== 'normal' && (
        <div className="flex items-start gap-2 text-soft">
          {d.level === 'protected' ? <ShieldCheck size={15} className="mt-px shrink-0" /> : <ShieldAlert size={15} className="mt-px shrink-0 text-warn" />}
          <span className="wrap min-w-0">{d.level === 'protected' ? 'Protected from cleanup. ' : 'Take care. '}{d.levelReason}</span>
        </div>
      )}

      {d.cats && item.files > 0 && <CategoryBar cats={d.cats} onPick={(c) => { showInUniverse(item.path, true); useStore.setState({ cats: [c] }); }} />}
      {!!d.largest?.length && (
        <div className="min-w-0">
          <h3 className="mb-0.5 font-semibold">Largest files</h3>
          {d.largest.map((f) => (
            <button key={key(f.path)} type="button" className="row -mx-1.5 h-auto min-h-[34px] w-[calc(100%+12px)] gap-2 px-1.5 py-1 text-left" title={f.path.join(' / ')} onClick={() => showInUniverse(f.path, false)}>
              <Dot cat={f.cat} /><span className="min-w-0 flex-1"><span className="block truncate">{f.name}</span><span className="block truncate text-[12px] text-dim">{parent(f.path).slice(item.path.length).join(' / ') || 'Directly here'}</span></span>
              <span className="num shrink-0 text-soft">{bytes(sizeOf(f, metric))}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
