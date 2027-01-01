import type { Snapshot, Volume } from './types';

/** How a drive's space splits up, using only measured numbers. */
export interface Account {
  /** Files the scan saw, with hard-linked data counted once. */
  scanned: number; shared: number;
  /** Used according to the system, but in no file the scan could see. */
  unseen: number;
  /** Seen by the scan beyond what the system reports, for example after changes in between. */
  over: number;
  free: number; total: number; used: number;
}
export function account(v: Pick<Volume, 'total' | 'used'>, s: Snapshot | null | undefined): Account {
  const used = v.used;
  const scanned = s ? Math.max(0, s.allocated - s.hardlinkShared) : 0;
  return { scanned, shared: s?.hardlinkShared ?? 0, unseen: s ? Math.max(0, used - scanned) : used, over: s ? Math.max(0, scanned - used) : 0, free: Math.max(0, v.total - used), total: v.total, used };
}
