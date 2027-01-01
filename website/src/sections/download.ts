import { $, $$ } from '../lib/dom';

/** Written by the release workflow from the published release. See scripts/release-manifest.mjs. */
export interface Release { version: string; tag: string; published: string; file: string; url: string; bytes: number; sha256: string; notes: string }
const RELEASES = 'https://github.com/LoganthP/DiskVerse/releases';

/** Only a complete description of a real file may become a download button. */
export function valid(r: unknown): r is Release {
  const x = r as Release;
  return !!x && /^\d+\.\d+\.\d+$/.test(x.version) && x.tag === `v${x.version}` && x.file?.endsWith('.exe') && x.url === `${RELEASES}/download/${x.tag}/${x.file}`
    && /^[0-9a-f]{64}$/.test(x.sha256) && x.bytes > 1_000_000 && !Number.isNaN(Date.parse(x.published)) && x.notes?.startsWith(`${RELEASES}/`);
}
const set = (sel: string, text: string) => $$(sel).forEach((e) => { e.textContent = text; });

export async function download() {
  const status = $('[data-status]');
  const command = $('[data-command]');
  try {
    const r: unknown = await fetch(`${import.meta.env.BASE_URL}release.json`, { cache: 'no-cache' }).then((x) => (x.ok ? x.json() : null));
    if (!valid(r)) throw new Error('no release');
    const mb = `${(r.bytes / 1048576).toFixed(1)} MB`;
    const day = new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date(r.published));
    $$<HTMLAnchorElement>('[data-download]').forEach((a) => { a.href = r.url; });
    $$<HTMLAnchorElement>('[data-notes]').forEach((a) => { a.href = r.notes; });
    set('[data-version]', r.version); set('[data-date]', day); set('[data-size]', mb); set('[data-sum]', r.sha256);
    set('[data-release-line]', `Version ${r.version}, ${mb}. Free and open source, for Windows 10 and 11.`);
    status.textContent = r.file;
    command.textContent = `Get-FileHash .\\${r.file} -Algorithm SHA256`;
    $('[data-sum-box]').hidden = false;
    const copy = $('[data-copy-sum]');
    copy.addEventListener('click', async () => {
      const label = $('span', copy);
      label.textContent = await navigator.clipboard.writeText(r.sha256).then(() => 'Copied', () => 'Select and copy it by hand');
      setTimeout(() => { label.textContent = 'Copy SHA-256'; }, 2400);
    });
  } catch {
    // Without a confirmed file the buttons lead to the list of releases and say so.
    set('[data-download-label]', 'See all releases on GitHub');
    status.textContent = 'The latest release could not be looked up, so this button opens the list on GitHub.';
    $('.facts').hidden = true;
  }
}
