import { motion } from 'motion/react';
import { arcPaths, CELLS } from '../lib/brand';
import { useCalm } from '../lib/hooks';

export function Logo({ size = 28, animate = false }: { size?: number; animate?: boolean }) {
  const move = animate && !useCalm();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="DiskVerse">
      {arcPaths().map((a, i) => (
        <motion.path
          key={a.d} d={a.d} fill="none" stroke={a.color} strokeWidth={9} strokeLinecap="round"
          initial={move ? { pathLength: 0, opacity: 0 } : false} animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.55, delay: 0.12 + i * 0.13, ease: [0.2, 0.7, 0.2, 1], opacity: { duration: 0.01, delay: 0.12 + i * 0.13 } }}
        />
      ))}
      {CELLS.map((c, i) => (
        <motion.rect
          key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx={3} fill="var(--solid)"
          initial={move ? { scale: 0 } : false} animate={{ scale: 1 }} style={{ originX: '50px', originY: '50px' }}
          transition={{ duration: 0.35, delay: i * 0.06, ease: [0.2, 0.7, 0.2, 1] }}
        />
      ))}
    </svg>
  );
}
