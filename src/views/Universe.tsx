import { ArrowLeft, ArrowRight, ArrowUp, Columns2, Focus, LayoutGrid, Orbit, PanelLeft, PanelRight, Search, Sparkle, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { BulkBar } from '../components/Bulk';
import { ContextMenu, type MenuState } from '../components/Menu';
import { Inspector } from '../components/Inspector';
import { Line, List } from '../components/List';
import { Banner, Button, CategoryBar, Check2, Dot, Empty, Failed, Modal, Presence, PathText, Segmented, Side, Skeleton, SkeletonRows, SortHead } from '../components/ui';
import { ago, bytes, dateTime, delta, fileDate, fileDateTime, key, parent, percent, plural, rootName, sizeOf } from '../lib/format';
import { CATS, LABEL, LEGEND, palette, rampColor } from '../lib/colors';
import { prefetch, useDebounced, useLoad, useQuery, useSticky, useTheme } from '../lib/hooks';
import { compareMarked, go, goBack, goForward, locate, navigate, pick, preview, saveSettings, select, setFull, showInUniverse, startScan, togglePanel, up, useMetric, useOffline, useSnapshot, useStore, type Mode, type Tint } from '../lib/store';
import { call } from '../lib/transport';
import { ATTR, type Category, type CatStat, type Item, type Path, type Snapshot, type SortKey, type TreeNode } from '../lib/types';
import { StorageMap } from '../viz/StorageMap';
import { InReview, isMenuKey, NoScan, useReview } from './common';

export function Universe() {
  const snap = useSnapshot();
  return snap ? <Explorer key={snap.lineage} snap={snap} /> : <NoScan />;
}

function Breadcrumbs({ snap, path, selected }: { snap: Snapshot; path: Path; selected: Path | null }) {
  const tail = selected && selected.length > path.length ? selected.slice(path.length) : [];
  return (
    <nav aria-label="Folder path" className="flex min-w-0 flex-1 items-center overflow-hidden">
      {[rootName(snap.root), ...path].map((name, i) => {
        const here = i === path.length;
        // Long paths keep their beginning and end.
        if (path.length > 5 && i > 1 && i < path.length - 2) return i === 2 ? <span key="gap" className="px-1 text-dim">…</span> : null;
        return (
          <span key={i} className="flex min-w-0 items-center">
            {i > 0 && <span className="text-dim" aria-hidden>/</span>}
            <button type="button" aria-current={here ? 'location' : undefined} title={i ? path.slice(0, i).join(' / ') : snap.root} onClick={() => navigate(path.slice(0, i))}
              className={`truncate rounded-[6px] px-1.5 py-1 hover:bg-hover ${here ? 'font-semibold' : 'text-soft'}`}>{name}</button>
          </span>
        );
      })}
      {!!tail.length && (
        <span className="flex min-w-0 items-center text-dim" data-testid="crumb-selected" title={`Selected: ${selected!.join(' / ')}`}>
          <span aria-hidden>/</span><span className="truncate px-1.5">{tail.length > 2 ? `… / ${tail.at(-1)}` : tail.join(' / ')}</span>
        </span>
      )}
    </nav>
  );
}

const View3D = lazy(() => import('../viz/three/View3D'));

function Explorer({ snap }: { snap: Snapshot }) {
  const { path, back, forward, selected, marked, mode, focus: quiet, full, panels, compare, cats, tint } = useStore();
  const focus = quiet || full;
  const offline = useOffline();
  const trash = useStore((s) => s.boot?.trash ?? 'Trash');
  const metric = useMetric();
  const theme = useTheme();
  const wants3d = useStore((s) => s.settings.view3d !== 'off');
  const flat = useStore((s) => s.flat);
  const three = mode !== 'treemap' && wants3d && !flat;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const folder = useQuery('inspect', { snapshot: snap.id, path });
  // Data and path travel together, so the map never pairs one folder's data with another's name.
  const tree = useQuery('tree', three ? null : { snapshot: snap.id, path, depth: mode === 'galaxy' ? 4 : 5, maxNodes: mode === 'galaxy' ? 2200 : 2600, metric, cats }, true);
  const here = folder.data?.cats;
  useEffect(() => {
    if (!here) return;
    const top = CATS.filter((c) => c !== 'other').reduce((a, c) => (sizeOf(here[CATS.indexOf(c)], metric) > sizeOf(here[CATS.indexOf(a)], metric) ? c : a));
    document.documentElement.style.setProperty('--glow', palette(theme)[top]);
  }, [here, metric, theme]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = useCallback((p: Path, isDir: boolean, x: number, y: number) => setMenu({ path: p, isDir, x, y, many: useStore.getState().marked }), []);
  const pair = marked.length === 2 ? (marked as [Path, Path]) : null;
  const map = { mode, metric, marked, tint, cats, title: path.at(-1) ?? rootName(snap.root), onNavigate: navigate, onUp: up, onPick: pick, onSelect: select, onPreview: preview, onMenu: openMenu };
  const t = tree.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-4 pt-0.5 pb-2.5">
      <div className="flex min-w-0 items-center gap-1">
        <Button kind="ghost" icon={<ArrowLeft size={15} />} aria-label="Back" title="Back (Alt+←)" disabled={!back.length} onClick={goBack} />
        <Button kind="ghost" icon={<ArrowRight size={15} />} aria-label="Forward" title="Forward (Alt+→)" disabled={!forward.length} onClick={goForward} />
        <Button kind="ghost" icon={<ArrowUp size={15} />} aria-label="Parent folder" title="Parent folder (Backspace)" disabled={!path.length} onClick={up} />
        <Breadcrumbs snap={snap} path={path} selected={selected} />
        <div className="flex shrink-0 items-center gap-1.5">
          {mode === 'treemap' && (
            <select className="field" aria-label="Colour shows" title="What the colours on the map mean" value={tint} onChange={(e) => useStore.setState({ tint: e.target.value as Tint })}>
              <option value="kind">Colour by kind</option><option value="heat">Colour by size</option><option value="age">Colour by age</option>
            </select>
          )}
          {mode !== 'treemap' && <Button aria-pressed={three} title={three ? 'Switch to the flat view' : 'Switch to the 3D view'} onClick={() => { useStore.setState({ flat: three }); if (!three && !wants3d) saveSettings({ view3d: 'auto' }); }}>3D</Button>}
          <Segmented label="Size shown" value={metric} onChange={(m) => saveSettings({ metric: m })} options={[{ id: 'allocated', label: 'On disk' }, { id: 'logical', label: 'File size' }]} />
          <Segmented<Mode> label="Visualization" value={mode} onChange={(m) => useStore.setState({ mode: m })}
            options={[{ id: 'treemap', label: 'Treemap', icon: <LayoutGrid size={14} /> }, { id: 'sunburst', label: 'Sunburst', icon: <Orbit size={14} /> }, { id: 'galaxy', label: 'Galaxy', icon: <Sparkle size={14} /> }]} />
          {focus && <Button icon={<Search size={14} />} aria-label="Search" title="Search (Ctrl+K)" onClick={() => useStore.setState({ dialog: 'palette' })} />}
          {!focus && <span className="flex">
            <Button kind="ghost" icon={<PanelLeft size={15} />} aria-label="Folder list" aria-pressed={panels.left} title={`${panels.left ? 'Hide' : 'Show'} the folder list ([)`} onClick={() => togglePanel('left')} />
            <Button kind="ghost" icon={<PanelRight size={15} />} aria-label="Details panel" aria-pressed={panels.right} title={`${panels.right ? 'Hide' : 'Show'} the details (])`} onClick={() => togglePanel('right')} />
          </span>}
          <Button icon={focus ? <X size={14} /> : <Focus size={14} />} aria-pressed={focus} title={focus ? 'Bring the panels back (F)' : 'Hide the panels (F)'} onClick={() => (full ? setFull(false) : useStore.setState({ focus: !focus }))}>{focus ? 'Exit focus' : 'Focus'}</Button>
        </div>
      </div>
      {offline && <Banner tone="warn">{snap.volume?.label} is not connected. This is its scan from {dateTime(snap.finished ?? snap.started)}; files cannot be opened or moved.</Banner>}
      {snap.stale > 0 && !offline && (
        <Banner action={<Button onClick={() => startScan([snap.root])}>Scan again</Button>}>
          {plural(snap.stale, 'file')} moved to the {trash} since this scan. The map leaves {snap.stale === 1 ? 'it' : 'them'} out. The space is free once you empty the {trash}.
        </Banner>
      )}
      {marked.length > 1 && (
        <BulkBar paths={marked} source="manual" onClear={() => select(null)}>
          <Button disabled={!pair} title={pair ? undefined : 'Select exactly two items to compare them'} icon={<Columns2 size={14} />} onClick={() => pair && compareMarked(pair)}>Compare</Button>
        </BulkBar>
      )}
      <div className="flex min-h-0 flex-1">
        {!focus && panels.left && <FolderList snap={snap} path={path} onMenu={openMenu} />}
        <section className="glass relative min-w-0 flex-1 p-1.5" aria-label="Storage map">
          {three ? (
            <Suspense fallback={<Skeleton className="h-full" />}><View3D {...map} place={snap.lineage} snapshot={snap.id} path={path} selected={selected} rootName={rootName(snap.root)} /></Suspense>
          ) : tree.error ? <Failed message={tree.error} /> : !t ? <Skeleton className="h-full" /> : !t.children?.length ? (
            <Empty title={t.attrs & ATTR.unread ? 'This folder could not be read' : cats.length ? 'No files of this kind here' : 'Nothing takes up space here'}
              action={cats.length ? <Button onClick={() => useStore.setState({ cats: [] })}>Show every kind</Button> : undefined}>
              {t.attrs & ATTR.unread ? 'The system denied access during the scan, so its size is unknown.' : cats.length ? 'Other folders may still contain some.' : 'The folder is empty, or every file in it has a size of zero.'}
            </Empty>
          ) : <StorageMap {...map} tree={t} base={tree.of!.path} title={tree.of!.path.at(-1) ?? rootName(snap.root)} />}
          {selected && (focus || !panels.right) && <Chosen snap={snap} path={selected} />}
        </section>
        {!focus && panels.right && <Inspector at={selected ?? path} />}
      </div>
      <Legend stats={here} age={`Scanned ${ago(snap.finished ?? snap.started)}`} />
      {menu && <ContextMenu at={menu} onClose={closeMenu} />}
      <Presence>{compare && <CompareDialog snap={snap} pair={compare} />}</Presence>
    </div>
  );
}

/** What is selected, when the details panel is hidden. */
function Chosen({ snap, path }: { snap: Snapshot; path: Path }) {
  const metric = useMetric();
  const { data } = useQuery('inspect', { snapshot: snap.id, path });
  const i = data?.item;
  return (
    <div className="glass absolute top-3 left-3 z-10 flex max-w-[min(440px,60%)] items-center gap-3 py-2 pr-2 pl-3" data-testid="selected-summary">
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold" title={path.join(' / ')}>{path.at(-1)}</div>
        <div className="num truncate text-soft">{i ? `${bytes(sizeOf(i, metric))}, ${i.isDir ? plural(i.files, 'file') : LABEL[i.cat]}` : 'Reading'}</div>
      </div>
      {i?.isDir ? <Button onClick={() => navigate(path)}>Open</Button> : i && <Button onClick={() => preview(path)}>Preview</Button>}
      <Button kind="ghost" icon={<X size={14} />} aria-label="Clear selection" title="Clear the selection (Esc)" onClick={() => select(null)} />
    </div>
  );
}

/** Kinds in the open folder. Clicking one filters the map and the list to it. */
function Legend({ stats, age }: { stats?: CatStat[]; age: string }) {
  const { cats, tint, mode } = useStore();
  const metric = useMetric();
  const colors = palette(useTheme());
  const toggle = (c: Category) => useStore.setState({ cats: cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c] });
  return (
    <div className="flex min-h-[24px] shrink-0 items-center gap-1 text-[12px] text-soft">
      <div role="group" aria-label="Filter by kind" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5 gap-y-1">
        {LEGEND.filter((c) => cats.includes(c) || (stats && sizeOf(stats[CATS.indexOf(c)], metric) > 0)).map((c) => (
          <button key={c} type="button" aria-pressed={cats.includes(c)} title={cats.includes(c) ? `Stop filtering by ${LABEL[c].toLowerCase()}` : `Show only ${LABEL[c].toLowerCase()}`} onClick={() => toggle(c)}
            className="row h-[24px] gap-1.5 border border-transparent px-1.5 aria-pressed:border-dim/60 aria-pressed:bg-raised aria-pressed:text-text">
            <span className="size-[9px] rounded-[3px]" style={{ background: colors[c], opacity: cats.length && !cats.includes(c) ? 0.35 : 1 }} />{LABEL[c]}
            {stats && <span className="num text-dim">{bytes(sizeOf(stats[CATS.indexOf(c)], metric))}</span>}
          </button>
        ))}
        {cats.length > 0 && <button type="button" className="row h-[24px] gap-1 px-1.5 font-medium text-text" onClick={() => useStore.setState({ cats: [] })}><X size={12} />Show every kind</button>}
      </div>
      {mode === 'treemap' && tint !== 'kind' && <TintKey tint={tint} />}
      <span className="shrink-0 text-dim">{age}</span>
    </div>
  );
}
function TintKey({ tint }: { tint: Tint }) {
  const theme = useTheme();
  const ramp = [0, 0.25, 0.5, 0.75, 1].map((t) => rampColor(t, theme));
  return (
    <span className="mr-4 flex shrink-0 items-center gap-2">{tint === 'heat' ? 'Small share' : 'Recently changed'}
      <span className="flex gap-px">{ramp.map((c) => <i key={c} className="h-[9px] w-5 first:rounded-l-[3px] last:rounded-r-[3px]" style={{ background: c }} />)}</span>
      {tint === 'heat' ? 'Large share of its folder' : 'Over 4 years ago'}
    </span>
  );
}

const PAGE = 400;
function FolderList({ snap, path, onMenu }: { snap: Snapshot; path: Path; onMenu: (p: Path, d: boolean, x: number, y: number) => void }) {
  const metric = useMetric();
  const { selected, marked, revision, cats } = useStore();
  const [sort, setSort] = useSticky<SortKey>('list.sort', 'size');
  const [desc, setDesc] = useSticky('list.desc', true);
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim());
  const [deep, setDeep] = useSticky('list.deep', false);
  const [rows, setRows] = useState<{ items: Item[]; total: number; of: string } | null>(null);
  const searching = deep && !!term;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  useEffect(() => setQ(''), [key(path)]);
  const load = useCallback(
    (offset: number) => (deep && term
      ? call('files', { snapshot: snap.id, path, filter: { name: term, includeDirs: true, categories: cats }, sort, desc, metric, limit: 1000, channel: 'explorer' }).then((r) => ({ items: r.items, total: r.items.length }))
      : call('children', { snapshot: snap.id, path, sort, desc, metric, filter: term, cats, offset, limit: PAGE })).then((r) => ({ ...r, of: key(path) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snap.id, key(path), sort, desc, metric, term, deep, revision, cats.join()],
  );
  useEffect(() => {
    let live = true;
    setBusy(true);
    load(0).finally(() => live && setBusy(false)).then((r) => live && (setRows(r), setError('')), (e) => live && e.code !== 'cancelled' && setError(e.message));
    return () => { live = false; };
  }, [load]);
  const more = useCallback(() => {
    if (!rows || rows.items.length >= rows.total) return;
    load(rows.items.length).then((r) => setRows((o) => (o === rows ? { ...o, items: [...o.items, ...r.items], total: r.total } : o)), () => {});
  }, [rows, load]);
  const keys = useMemo(() => new Set(marked.map(key)), [marked]);
  const waiting = useReview();
  const top = Math.max(1, ...(rows?.items.slice(0, 50).map((i) => sizeOf(i, metric)) ?? []));
  const total = rows?.items.reduce((a, i) => a + sizeOf(i, metric), 0) ?? 0;
  const head = { sort, desc, onSort: (k: SortKey, d: boolean) => { setSort(k); setDesc(d); } };
  return (
    <Side id="folder" side="left" width={280} min={220} max={460} className="p-2" label="Folder contents" testid="folder-list">
      <div className="flex items-center gap-1.5">
        <div className="field flex flex-1 items-center gap-2">
          <Search size={13} className="shrink-0 text-dim" />
          <input className="min-w-0 flex-1 bg-transparent outline-none" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this folder" aria-label="Find in this folder" />
        </div>
        </div>
      <label className="flex h-[26px] items-center gap-2 px-1 pt-1 text-soft"><Check2 on={deep} onChange={() => setDeep(!deep)} label="Also search subfolders" />Also search subfolders</label>
      <div className="flex items-center gap-3 px-2 pt-2 pb-1">
        <SortHead id="name" {...head} className="flex-1">Name</SortHead>
        <SortHead id="type" {...head}>Type</SortHead><SortHead id="modified" {...head}>Date</SortHead><SortHead id="size" {...head}>Size</SortHead>
      </div>
      {error ? <Failed message={error} /> : !rows || (busy && rows.of !== key(path)) ? <SkeletonRows /> : !rows.items.length ? (
        <Empty title={term ? 'No match' : 'Empty folder'}>{term ? (deep ? 'Nothing below this folder has that name.' : 'Tick “Also search subfolders” to look deeper.') : null}</Empty>
      ) : (
        <List
          items={rows.items} height={searching ? 46 : 34} label="Folder contents" onEnd={more} scrollTo={selected ? rows.items.findIndex((i) => key(i.path) === key(selected)) : undefined}
          render={(i) => (
            <Line
              aria-selected={keys.has(key(i.path))} tabIndex={0} title={i.path.join(' / ')} className={`row relative cursor-default gap-2 px-1.5 ${searching ? 'h-[45px]' : 'h-[33px]'}`}
              onPointerEnter={() => i.isDir && !searching && prefetch('inspect', { snapshot: snap.id, path: i.path })}
              onClick={(e) => {
                if (e.detail > 1) { if (e.detail === 2) i.isDir ? navigate(i.path) : (select(i.path), preview(i.path)); return; }
                if (e.ctrlKey || e.metaKey || e.shiftKey) select(i.path, true);
                else pick(i.path);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.stopPropagation(); if (i.isDir) navigate(i.path); else { select(i.path); preview(i.path); } }
                if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); select(i.path, true); }
                if (isMenuKey(e)) { e.preventDefault(); if (!keys.has(key(i.path))) select(i.path); const r = e.currentTarget.getBoundingClientRect(); onMenu(i.path, i.isDir, r.left + 40, r.bottom); }
              }}
              onContextMenu={(e) => { e.preventDefault(); if (!keys.has(key(i.path))) select(i.path); onMenu(i.path, i.isDir, e.clientX, e.clientY); }}
            >
              <Check2 on={keys.has(key(i.path))} onChange={() => select(i.path, true)} label={`Select ${i.name}`} />
              <Dot cat={i.cat} />
              <span className="min-w-0 flex-1"><span className={`block truncate ${i.isDir ? 'font-medium' : 'text-soft'}`}>{i.name}{i.isDir && <span className="text-dim"> /</span>}{waiting.has(key(i.path)) && <> <InReview /></>}</span>
                {searching && <PathText path={parent(i.path)} className="text-[12px] text-dim" />}</span>
              <span className="num shrink-0 text-soft">{sort === 'modified' ? fileDate(i.modified) : i.attrs & ATTR.unread ? 'Unread' : bytes(sizeOf(i, metric))}</span>
              <span className="absolute right-1.5 bottom-px left-[50px] h-[2px]" aria-hidden>
                <span className="block h-full rounded bg-dim/45" style={{ width: `${(sizeOf(i, metric) / top) * 100}%` }} />
              </span>
            </Line>
          )}
        />
      )}
      <div className="num px-2 pt-1.5 text-[12px] text-dim">
        {rows ? `${plural(rows.total, 'item')}${rows.items.length === rows.total ? `, ${bytes(total)}` : ''}${keys.size > 1 ? `, ${keys.size} selected` : ''}` : ''}
      </div>
    </Side>
  );
}


function CompareDialog({ snap, pair }: { snap: Snapshot; pair: [Path, Path] }) {
  const metric = useMetric();
  const { data, error } = useLoad(
    () => Promise.all(pair.map(async (path) => {
      const [info, tree] = await Promise.all([
        call('inspect', { snapshot: snap.id, path }),
        call('tree', { snapshot: snap.id, path, depth: 4, maxNodes: 700, metric }).catch(() => null as TreeNode | null),
      ]);
      return { path, info, tree };
    })),
    [snap.id, metric],
  );
  const folders = !!data?.every((d) => d.info.item.isDir);
  const both = useQuery('compareFolders', folders ? { snapshot: snap.id, a: pair[0], b: pair[1] } : null);
  const close = () => useStore.setState({ compare: null });
  const c = both.data;
  const names = data?.map((d) => d.info.item.name) ?? [];
  return (
    <Modal title="Compare side by side" width={1040} onClose={close}>
      {error ? <Failed message={error} /> : !data ? <Skeleton className="h-[420px]" /> : (
        <div className="grid grid-cols-2 gap-x-5 gap-y-3">
          {folders && (
            <section className="col-span-2 rounded-[10px] border border-line px-3.5 py-3" aria-label="Contents in common" data-testid="folder-comparison">
              {both.error ? <p className="text-soft">{both.error}</p> : !c ? <Skeleton className="h-[72px]" /> : (
                <>
                  <div className="flex h-[10px] gap-[2px] overflow-hidden rounded-[4px]" aria-hidden>
                    {[[c.same, 'var(--solid)'], [c.different, 'var(--soft)'], [c.onlyA.count, 'var(--dim)'], [c.onlyB.count, 'color-mix(in srgb, var(--dim) 50%, transparent)']].map(([n, bg], i) => Number(n) > 0 && <span key={i} style={{ flexGrow: Number(n), background: String(bg), minWidth: 3 }} className="basis-0" />)}
                  </div>
                  <dl className="num mt-2 grid grid-cols-4 gap-3">
                    <div><dt className="text-dim">Same name, size and date</dt><dd className="font-semibold">{plural(c.same, 'file')}</dd></div>
                    <div><dt className="text-dim">Same name, different</dt><dd className="font-semibold">{plural(c.different, 'file')}</dd></div>
                    {([[names[0], c.onlyA], [names[1], c.onlyB]] as const).map(([n, t], i) => <div key={i} className="min-w-0"><dt className="truncate text-dim" title={n}>Only in {n}</dt><dd className="font-semibold">{plural(t.count, 'file')}, {bytes(sizeOf(t, metric))}</dd></div>)}
                  </dl>
                  <p className="mt-2 text-soft">{c.duplicatesChecked
                    ? c.sharedGroups ? `${plural(c.sharedGroups, 'file')} with identical content in both folders, ${bytes(c.sharedBytes)}, verified byte for byte.` : 'The duplicate search found no content that is in both folders.'
                    : <>Files are matched by name, size and date. Run a <button type="button" className="underline underline-offset-2" onClick={() => { close(); go('duplicates'); }}>duplicate search</button> to compare their contents.</>}</p>
                </>
              )}
            </section>
          )}
          {data.map((d, n) => {
            const { item } = d.info;
            const mine = sizeOf(item, metric);
            const other = sizeOf(data[1 - n].info.item, metric);
            return (
              <div key={n} className="grid min-w-0 content-start gap-2.5">
                <div className="min-w-0">
                  <h3 className="truncate text-[15px] font-semibold" title={item.name}>{item.name}</h3>
                  <p className="wrap line-clamp-2 text-dim" title={d.info.location}>{d.info.location}</p>
                </div>
                <div className="num text-[21px] leading-tight font-semibold tracking-tight">{bytes(mine)}
                  <span className="ml-2 text-[13px] font-normal text-soft">{percent(mine, mine + other)} of both{mine !== other && `, ${delta(mine - other)}`}</span></div>
                {item.isDir && d.tree?.children ? (
                  <div className="h-[210px]">
                    <StorageMap tree={d.tree} base={d.path} mode="treemap" metric={metric} marked={[]} title={item.name} controls={false}
                      onNavigate={(p) => { close(); navigate(p); }} onPreview={(p) => { close(); locate(p); }} onPick={(p) => { if (p) { close(); locate(p); } }} onSelect={() => {}} />
                  </div>
                ) : <p className="text-soft">{item.isDir ? 'Nothing to draw here.' : `A single file, modified ${fileDateTime(item.modified)}.`}</p>}
                {item.isDir && <p className="text-soft">{plural(item.files, 'file')} in {plural(item.dirs, 'folder')}</p>}
                {d.info.cats && <CategoryBar cats={d.info.cats} />}
                {c && !!c[n ? 'largestOnlyB' : 'largestOnlyA'].length && (
                  <div className="min-w-0"><h4 className="font-semibold">Largest files only here</h4>
                    {c[n ? 'largestOnlyB' : 'largestOnlyA'].slice(0, 5).map((f) => <button key={key(f.path)} type="button" title={f.path.join(' / ')} className="row -mx-1.5 h-[27px] w-[calc(100%+12px)] gap-2 px-1.5" onClick={() => { close(); showInUniverse([...d.path, ...f.path], false); }}><Dot cat={f.cat} /><span className="min-w-0 flex-1 truncate text-left">{f.path.join(' / ')}</span><span className="num text-soft">{bytes(metric === 'logical' ? Math.max(f.beforeLogical, f.afterLogical) : Math.max(f.beforeAllocated, f.afterAllocated))}</span></button>)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
