import { ArrowLeft, Eye, File, FileDown, Folder, HardDrive, Keyboard, Moon, RefreshCw, ScanSearch, Search } from 'lucide-react';
import { motion } from 'motion/react';
import { useMemo, useState, type ReactNode } from 'react';
import { ago, bytes, key, rootName, scanName, sizeOf } from '../lib/format';
import { useDebounced, useLoad, useTheme } from '../lib/hooks';
import { finished, go, locate, navigate, saveSettings, selectSnapshot, startScan, useMetric, useSnapshot, useStore } from '../lib/store';
import { call } from '../lib/transport';
import { fuzzy } from '../viz/layout';
import { VIEWS } from './Shell';
import { Kbd, Modal } from './ui';

/** "C:\\Users\\..." or "/home/...": something with a definite place. */
export const isPath = (q: string) => /^"?([a-z]:([\\/]|$)|\/.|\\\\)/i.test(q.trim());

interface Entry { id: string; icon: ReactNode; label: string; note?: string; run: () => void }

export function CommandPalette() {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const snap = useSnapshot();
  const metric = useMetric();
  const theme = useTheme();
  const { recent, volumes, snapshots } = useStore();
  const term = useDebounced(q.trim(), 140);
  const close = () => useStore.setState({ dialog: null });
  const found = useLoad(
    () => (snap && term.length > 1 && !isPath(term) ? call('files', { snapshot: snap.id, path: [], filter: { name: term, includeDirs: true }, sort: 'size', desc: true, metric, limit: 40, channel: 'palette' }) : null),
    [snap?.id, term, metric],
  );
  // The index answers for larger files at once; the full search follows a moment later.
  const quick = useLoad(
    () => (snap && term.length > 1 && !isPath(term) ? call('files', { snapshot: snap.id, path: [], filter: { name: term }, sort: 'size', desc: true, metric, limit: 12, channel: 'palette-quick', quick: true }) : null),
    [snap?.id, term, metric],
  );
  const places = useLoad(() => (isPath(term) ? call('locate', { path: term }) : null), [term]);
  /** The newest scan of every other drive or folder. */
  const others = useMemo(() => snapshots.filter((s, i) => finished(s) && s.lineage !== snap?.lineage && snapshots.findIndex((x) => finished(x) && x.lineage === s.lineage) === i).slice(0, 5), [snapshots, snap?.lineage]);
  const away = useLoad(
    () => (others.length && term.length > 1 && !isPath(term) ? Promise.all(others.map((s) => call('files', { snapshot: s.id, path: [], filter: { name: term }, sort: 'size', desc: true, metric, limit: 4, channel: `palette-${s.id}`, quick: true }).then((r) => ({ s, items: r.items }), () => ({ s, items: [] })))) : null),
    [others, term, metric],
  );
  const entries = useMemo<Entry[]>(() => {
    const actions: Entry[] = [
      ...VIEWS.map((v) => ({ id: v.id, icon: v.icon, label: v.label, note: 'Go to', run: () => go(v.id) })),
      { id: 'scan', icon: <ScanSearch size={17} />, label: 'Scan storage', run: () => useStore.setState({ dialog: 'scan' }) },
      ...(snap ? [{ id: 'rescan', icon: <RefreshCw size={17} />, label: `Scan ${rootName(snap.root)} again`, run: () => { close(); startScan([snap.root]); } }] : []),
      ...volumes.map((v) => ({ id: `v${v.id}`, icon: <ScanSearch size={17} />, label: `Scan ${v.label} (${v.mount})`, run: () => { close(); startScan([v.mount]); } })),
      { id: 'theme', icon: <Moon size={17} />, label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`, run: () => { close(); saveSettings({ theme: theme === 'dark' ? 'light' : 'dark' }); } },
      { id: 'focus', icon: <Eye size={17} />, label: 'Focus on the open folder', run: () => { go('universe'); useStore.setState({ focus: true }); } },
      ...(snap ? [{ id: 'report', icon: <FileDown size={17} />, label: 'Export a storage report', run: () => useStore.setState({ dialog: 'report' }) }] : []),
      { id: 'keys', icon: <Keyboard size={17} />, label: 'Keyboard shortcuts', run: () => useStore.setState({ dialog: 'shortcuts' }) },
    ];
    const recents = recent.map((p) => ({
      id: `r${key(p)}`, icon: <ArrowLeft size={17} />, label: p.at(-1)!, note: p.slice(0, -1).join(' / ') || 'Recent', run: () => { go('universe'); navigate(p); },
    }));
    if (isPath(q)) return (places.data ?? []).map((p) => ({
      id: `p${p.snapshot}`, icon: p.isDir ? <Folder size={17} /> : <File size={17} />, label: p.found ? p.path.at(-1) ?? p.root : `Closest: ${p.path.at(-1) ?? p.root}`,
      note: `${p.label ? `${p.label}, ` : ''}scan of ${p.root}, ${ago(p.started)}`, run: async () => { close(); await selectSnapshot(p.snapshot); locate(p.path); },
    }));
    const files = term.length > 1 && q.trim() ? (found.data?.items ?? quick.data?.items ?? []).map((f) => ({
      id: `f${key(f.path)}`, icon: f.isDir ? <Folder size={17} /> : <File size={17} />, label: f.name,
      note: `${f.path.slice(0, -1).join(' / ')}  ${bytes(sizeOf(f, metric))}`, run: () => { close(); locate(f.path); },
    })) : [];
    const far = term.length > 1 && q.trim() ? (away.data ?? []).flatMap(({ s, items }) => items.map((f) => ({
      id: `o${s.id}${key(f.path)}`, icon: <HardDrive size={17} />, label: f.name, note: `${scanName(s)}  ${bytes(sizeOf(f, metric))}`,
      run: async () => { close(); await selectSnapshot(s.id); locate(f.path); },
    }))) : [];
    const rank = (l: Entry[]) => l.map((e) => ({ e, s: fuzzy(q, e.label) })).filter((x) => x.s !== null).sort((a, b) => b.s! - a.s!).map((x) => x.e);
    return q.trim() ? [...rank(actions).slice(0, 6), ...files, ...far] : [...recents, ...actions];
  }, [q, term, found.data, quick.data, places.data, away.data, recent, snap, volumes, theme, metric]);
  const i = Math.min(at, entries.length - 1);
  return (
    <motion.div className="fixed inset-0 z-40 flex justify-center bg-[rgb(4_10_16/0.45)] pt-[11vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div role="dialog" aria-modal="true" aria-label="Command palette" initial={{ y: -8, scale: 0.985 }} animate={{ y: 0, scale: 1 }} transition={{ duration: 0.16 }} className="sheet flex h-fit max-h-[62vh] w-[600px] flex-col overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={17} className="text-dim" />
          <input
            autoFocus role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={entries[i] && `p-${i}`} aria-label="Search files, folders and actions"
            className="h-[50px] flex-1 bg-transparent text-[15px] outline-none placeholder:text-dim" placeholder="Search, or paste a full path" value={q}
            onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') setAt(Math.min(i + 1, entries.length - 1));
              else if (e.key === 'ArrowUp') setAt(Math.max(0, i - 1));
              else if (e.key === 'Enter') entries[i]?.run();
              else return;
              e.preventDefault();
              document.getElementById(`p-${i}`)?.scrollIntoView({ block: 'nearest' });
            }}
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul id="palette-list" role="listbox" className="scroll p-1.5">
          {entries.map((e, n) => (
            <li key={e.id} id={`p-${n}`} role="option" aria-selected={n === i} className="row h-[38px] cursor-pointer gap-3 px-3" onMouseMove={() => setAt(n)} onClick={e.run}>
              <span className="text-soft">{e.icon}</span><span className="max-w-[55%] truncate">{e.label}</span><span className="ml-auto truncate text-dim">{e.note}</span>
            </li>
          ))}
          {!entries.length && <li className="p-6 text-center text-soft">{found.loading || places.loading ? 'Searching' : isPath(q) ? 'No scan covers this path. Scan its drive or folder first.' : `Nothing matches “${q}”`}</li>}
        </ul>
      </motion.div>
    </motion.div>
  );
}

const KEYS: [string, string][] = [
  ['Ctrl K', 'Search, or go to a pasted path'], ['Ctrl 1 to 0', 'Switch section'], ['Ctrl N', 'Scan storage'], ['F5', 'Scan the current location again'],
  ['Alt ← / Alt →', 'Back and forward between folders'], ['Alt ↑ or Backspace', 'Parent folder'], ['Click', 'Select; click again to let go'], ['Double click', 'Open a folder, preview a file'], ['Arrow keys', 'Select the next item on the map'],
  ['Enter', 'Open the selected folder'], ['Space', 'Preview the selected file'], ['+ / − / 0', 'Zoom the map, reset'], ['Ctrl click', 'Select several items'],
  ['Esc', 'Let go of the selection, then leave full screen or focus'], ['Shift arrows', 'Turn the 3D view'], ['O / P / T', 'Turn, move, or view from above in 3D'], ['F / F11', 'Focus mode, full screen'], ['[ / ]', 'Hide or show the side panels'], ['Delete', 'Add the selection to cleanup review'], ['?', 'Show this list'],
];
export function Shortcuts() {
  return (
    <Modal title="Keyboard shortcuts" width={480} onClose={() => useStore.setState({ dialog: null })}>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2.5 pb-1">
        {KEYS.map(([k, v]) => <div key={k} className="contents"><dt><Kbd>{k}</Kbd></dt><dd className="text-soft">{v}</dd></div>)}
      </dl>
    </Modal>
  );
}
