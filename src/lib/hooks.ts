import { useEffect, useRef, useState } from 'react';
import { record } from './perf';
import { useStore } from './store';
import { call } from './transport';
import type { Theme } from './colors';
import type { Commands } from './types';

// ---- Cached queries ----
// A page that was open before shows its previous answer at once and refreshes it quietly.

interface Kept { data: unknown; rev: number }
const kept = new Map<string, Kept>();
const flying = new Map<string, Promise<unknown>>();
export const forgetQueries = () => kept.clear();

function ask(id: string, rev: number, cmd: keyof Commands, args: unknown): Promise<unknown> {
  const f = `${id}@${rev}`;
  const running = flying.get(f);
  if (running) return running;
  const t = performance.now();
  const p = (call as (c: string, a: unknown) => Promise<unknown>)(cmd, args)
    .then((data) => {
      record(`Waiting for ${cmd}`, performance.now() - t);
      kept.delete(id);
      kept.set(id, { data, rev });
      if (kept.size > 80) kept.delete(kept.keys().next().value!);
      return data;
    })
    .finally(() => flying.delete(f));
  flying.set(f, p);
  return p;
}
/** Starts loading something the user is about to need. */
export function prefetch<K extends keyof Commands>(cmd: K, args: Commands[K][0]) {
  const id = `${cmd}${JSON.stringify(args ?? null)}`;
  const rev = useStore.getState().revision;
  if (kept.get(id)?.rev !== rev) ask(id, rev, cmd, args ?? null).catch(() => {});
}

export interface Query<K extends keyof Commands> {
  data: Commands[K][1] | null; error: string | null; loading: boolean;
  /** The arguments `data` answers. Differs from the current ones while `keep` bridges a change. */
  of: Commands[K][0] | null;
}
/** `keep` shows the previous answer while the next one loads; without it a change starts empty. */
export function useQuery<K extends keyof Commands>(cmd: K, args: Commands[K][0] | null, keep = false): Query<K> {
  const rev = useStore((s) => s.revision);
  const id = args === null ? '' : `${cmd}${JSON.stringify(args ?? null)}`;
  const [, bump] = useState(0);
  const err = useRef<{ id: string; text: string } | null>(null);
  const last = useRef<{ id: string; data: Commands[K][1]; of: Commands[K][0] } | null>(null);
  const hit = id ? kept.get(id) : undefined;
  if (hit && args !== null) last.current = { id, data: hit.data as Commands[K][1], of: args };
  useEffect(() => {
    if (!id || kept.get(id)?.rev === rev) return;
    let live = true;
    ask(id, rev, cmd, args ?? null).then(
      () => { err.current = null; if (live) bump((n) => n + 1); },
      (e) => { if (live && e.code !== 'cancelled') { err.current = { id, text: e.message }; bump((n) => n + 1); } },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, rev]);
  const shown = last.current && (last.current.id === id || (keep && id)) ? last.current : null;
  const error = err.current?.id === id && id ? err.current.text : null;
  return { data: shown?.data ?? null, of: shown?.of ?? null, error, loading: !!id && !error && (shown?.id !== id || kept.get(id)?.rev !== rev) };
}

// ---- State that outlives a page ----

const session = new Map<string, unknown>();
/** Filters and sort orders stay as they were when a page is opened again. */
export function useSticky<T>(name: string, init: T) {
  const [v, set] = useState<T>(() => (session.has(name) ? (session.get(name) as T) : init));
  const put = (x: T | ((o: T) => T)) => set((o) => { const n = typeof x === 'function' ? (x as (o: T) => T)(o) : x; session.set(name, n); return n; });
  return [v, put] as const;
}

/** Loads data and ignores answers that arrive after the inputs changed. */
export function useLoad<T>(work: () => Promise<T> | null, deps: unknown[]) {
  const [state, set] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    const p = work();
    if (!p) {
      set({ data: null, error: null, loading: false });
      return;
    }
    set((s) => ({ ...s, loading: true }));
    p.then(
      (data) => live && set({ data, error: null, loading: false }),
      (e) => live && e.code !== 'cancelled' && set({ data: null, error: e.message, loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => set({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, size] as const;
}

export function useMedia(q: string) {
  const [on, set] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => set(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

export function useTheme(): Theme {
  const t = useStore((s) => s.settings.theme);
  const dark = useMedia('(prefers-color-scheme: dark)');
  return t === 'dark' || t === 'light' ? t : dark ? 'dark' : 'light';
}
export function useCalm(): boolean {
  const s = useStore((x) => x.settings.reduceMotion);
  return useMedia('(prefers-reduced-motion: reduce)') || !!s;
}
export function useDebounced<T>(v: T, ms = 220): T {
  const [d, set] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => set(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}
