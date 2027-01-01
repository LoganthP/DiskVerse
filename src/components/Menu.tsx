import { Copy, Eye, EyeOff, FolderOpen, FolderSearch, ListChecks, ListPlus, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { count, key } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { absolute, addToCleanup, copy, exclude, moveToBin, navigate, open, openReview, preview, reveal, revealAll, showInUniverse, useOffline, useStore } from '../lib/store';
import type { Path } from '../lib/types';

/** `many` is the selection the clicked row belongs to. */
export interface MenuState { path: Path; isDir: boolean; x: number; y: number; many?: Path[] }

export function ContextMenu({ at, onClose }: { at: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const bin = useStore((s) => s.boot?.trash ?? 'Trash');
  const snapshot = useStore((s) => s.current);
  const away = useOffline();
  const many = at.many && at.many.length > 1 && at.many.some((p) => key(p) === key(at.path)) ? at.many : null;
  const { data } = useQuery('inspect', snapshot ? { snapshot, path: at.path } : null);
  const kept = !many && data?.level === 'protected' ? data.levelReason ?? 'Protected from cleanup' : null;
  // Inside the window whatever its height turns out to be.
  useLayoutEffect(() => {
    const r = ref.current!;
    setPos({ left: Math.max(8, Math.min(at.x, innerWidth - r.offsetWidth - 8)), top: Math.max(8, Math.min(at.y, innerHeight - r.offsetHeight - 8)) });
  }, [at]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector('button')?.focus();
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    const k = (e: KeyboardEvent) => {
      const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape' || e.key === 'Tab') { onClose(); before?.focus?.(); } else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
      else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
      else if (e.key === 'Home') items[0]?.focus();
      else if (e.key === 'End') items.at(-1)?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', k, true);
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', k, true); };
  }, [onClose]);
  const item = (icon: ReactNode, text: string, run: () => void, o: { off?: string | boolean | null; bad?: boolean } = {}) => (
    <button type="button" role="menuitem" disabled={!!o.off} title={typeof o.off === 'string' ? o.off : undefined} className={`row h-[30px] w-full gap-2.5 px-2.5 text-left disabled:opacity-45 ${o.bad ? 'text-bad' : ''}`} onClick={() => { onClose(); run(); }}>
      {icon}{text}
    </button>
  );
  const line = <hr className="mx-2 my-1 border-line" />;
  const off = away && 'The drive is not connected';
  const n = many ? count(many.length) : '';
  return (
    <motion.div
      ref={ref} role="menu" aria-label="Actions" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.1 }}
      className="sheet fixed z-50 w-[240px] p-1.5" style={{ borderRadius: 11, ...pos }}
    >
      {many ? <>
        {item(<FolderOpen size={15} />, `Show ${n} in the file manager`, () => revealAll(many), { off })}
        {item(<Copy size={15} />, `Copy ${n} paths`, () => copy(many.map(absolute).join('\n'), many.length))}
      </> : <>
        {at.isDir ? item(<FolderSearch size={15} />, 'Explore', () => (useStore.getState().view === 'universe' ? navigate(at.path) : showInUniverse(at.path, true))) : item(<Eye size={15} />, 'Preview', () => preview(at.path), { off })}
        {item(<SquareArrowOutUpRight size={15} />, 'Open', () => open(at.path), { off })}
        {item(<FolderOpen size={15} />, 'Show in the file manager', () => reveal(at.path), { off })}
        {item(<Copy size={15} />, 'Copy path', () => copy(absolute(at.path)))}
      </>}
      {!!at.path.length && <>
        {line}
        {!many && item(<EyeOff size={15} />, 'Skip in future scans', () => exclude(at.path))}
        {!many && data?.queued ? item(<ListChecks size={15} />, 'Already in review, show it', () => openReview(at.path)) : item(<ListPlus size={15} />, many ? `Add ${n} to review` : 'Add to review', () => addToCleanup(many ?? [at.path], 'manual'), { off: off || kept })}
        {line}
        {item(<Trash2 size={15} />, many ? `Move ${n} to ${bin}` : `Move to ${bin}`, () => moveToBin(many ?? [at.path]), { off: off || kept, bad: true })}
      </>}
    </motion.div>
  );
}
