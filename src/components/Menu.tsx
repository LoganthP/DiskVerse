import { Copy, Eye, EyeOff, FolderOpen, FolderSearch, ListPlus, SquareArrowOutUpRight } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { absolute, addToCleanup, copy, exclude, navigate, open, preview, reveal, useStore } from '../lib/store';
import type { Path } from '../lib/types';

export interface MenuState { path: Path; isDir: boolean; x: number; y: number }

export function ContextMenu({ at, onClose }: { at: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const marked = useStore((s) => s.marked);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    const k = (e: KeyboardEvent) => {
      const items = [...(ref.current?.querySelectorAll('button') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
      else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', k, true);
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', k, true); };
  }, [onClose]);
  const item = (icon: ReactNode, text: string, run: () => void) => (
    <button type="button" role="menuitem" className="row h-[30px] w-full gap-2.5 px-2.5 text-left" onClick={() => { onClose(); run(); }}>
      {icon}{text}
    </button>
  );
  const many = marked.length > 1 ? marked : [at.path];
  return (
    <motion.div
      ref={ref} role="menu" aria-label="Actions" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.1 }}
      className="sheet fixed z-50 w-[230px] p-1.5" style={{ borderRadius: 11, left: Math.min(at.x, innerWidth - 240), top: Math.min(at.y, innerHeight - 250) }}
    >
      {at.isDir && item(<FolderSearch size={15} />, 'Explore folder', () => navigate(at.path))}
      {!at.isDir && item(<Eye size={15} />, 'Preview', () => preview(at.path))}
      {item(<SquareArrowOutUpRight size={15} />, 'Open', () => open(at.path))}
      {item(<FolderOpen size={15} />, 'Show in folder', () => reveal(at.path))}
      {item(<Copy size={15} />, 'Copy path', () => copy(absolute(at.path)))}
      {!at.isDir && item(<ListPlus size={15} />, many.length > 1 ? `Add ${many.length} to cleanup review` : 'Add to cleanup review', () => addToCleanup(many, 'manual'))}
      {item(<EyeOff size={15} />, 'Skip in future scans', () => exclude(at.path))}
    </motion.div>
  );
}
