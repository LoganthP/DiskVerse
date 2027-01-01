import type { Commands, EngineEvent } from './types';

/** The desktop shell in production, the localhost bridge in end-to-end tests. */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export class EngineError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Where the webview fetches a picture, sound or film from. WebView2 cannot use custom schemes directly. */
export const mediaUrl = (token: string) =>
  !isDesktop ? `/media/${token}` : navigator.userAgent.includes('Windows') ? `http://dvmedia.localhost/${token}` : `dvmedia://localhost/${token}`;

type Args<K extends keyof Commands> = Commands[K][0] extends void ? [] : [Commands[K][0]];

export async function call<K extends keyof Commands>(cmd: K, ...args: Args<K>): Promise<Commands[K][1]> {
  const request = { cmd, args: args[0] ?? null };
  try {
    if (isDesktop) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<Commands[K][1]>('engine', { request });
    }
    const r = await fetch('/rpc', { method: 'POST', body: JSON.stringify(request) });
    const body = await r.json();
    if (!r.ok) throw body;
    return body;
  } catch (e) {
    const x = e as { code?: string; message?: string };
    throw new EngineError(x?.code ?? 'unknown', x?.message ?? String(e));
  }
}

export async function listen(on: (e: EngineEvent) => void): Promise<() => void> {
  if (isDesktop) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<EngineEvent>('engine', (e) => on(e.payload));
  }
  let live = true;
  // Like the desktop shell, a new listener receives new events only.
  let next = (await (await fetch('/events')).json()).next as number;
  (async () => {
    while (live) {
      try {
        const r = await (await fetch(`/events?from=${next}`)).json();
        next = r.next;
        r.events.forEach(on);
      } catch {
        /* the bridge is restarting */
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  })();
  return () => {
    live = false;
  };
}

/** Native folder picker. Outside the desktop shell the interface offers a text field instead. */
export async function pickFolders(): Promise<string[]> {
  if (!isDesktop) return [];
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: true, title: 'Choose folders to scan' });
  return r ? (Array.isArray(r) ? r : [r]) : [];
}

export async function pickSave(name: string, kinds: { name: string; extensions: string[] }[]): Promise<string | null> {
  if (!isDesktop) return null;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({ defaultPath: name, filters: kinds });
}

export async function notify(title: string, body: string) {
  if (!isDesktop || document.hasFocus()) return;
  const n = await import('@tauri-apps/plugin-notification');
  if ((await n.isPermissionGranted()) || (await n.requestPermission()) === 'granted') n.sendNotification({ title, body });
}
