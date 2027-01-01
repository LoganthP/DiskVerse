import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type Rig } from './fixture';

const LONG = 'a_rather_long_model_name_without_any_spaces_that_goes_on_and_on-weights.v2.quantized';
const PAGES = ['Command Center', 'Storage Universe', 'Large Files', 'Duplicate Finder', 'Intelligence', 'Storage Time Machine', 'Smart Cleanup Planner', 'History', 'Settings', 'Compare folders'];

async function library(rig: Rig, settings: object = {}) {
  rig.file('Videos/2026/trip.mp4', 6);
  rig.file('Videos/2025/clip.mp4', 3);
  rig.file('Music/song.flac', 4);
  rig.file(`AppData/Local/Programs/an-ide-with-a-very-long-folder-name/resources/app/extensions/${LONG}.bin`, 5);
  for (let i = 0; i < 25; i++) rig.file(`Pictures/Camera/IMG_${i}.jpg`, 0.2);
  await rig.settings(settings);
  return rig.scan();
}

/** Boxes that leave the window, scroll sideways, or cut content off without an ellipsis. */
const flaws = (page: Page) => page.evaluate(() => {
  const out = new Set<string>();
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) out.add('the window itself scrolls');
  for (const e of document.querySelectorAll<HTMLElement>('main *')) {
    const c = getComputedStyle(e);
    const b = e.getBoundingClientRect();
    if (!b.width || !b.height || !e.clientWidth || c.visibility === 'hidden') continue;
    const who = `${e.tagName}.${String(e.className).slice(0, 50)} "${(e.textContent ?? '').slice(0, 30)}"`;
    if (b.right > innerWidth + 1) out.add(`outside the window: ${who}`);
    if (['auto', 'scroll'].includes(c.overflowX) && e.scrollWidth > e.clientWidth + 1) out.add(`scrolls sideways: ${who}`);
    if (c.overflowX === 'hidden' && c.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 2 && !e.querySelector('canvas') && !/skeleton|map-label/.test(e.className)) out.add(`cut off: ${who}`);
  }
  return [...out];
});

for (const [width, height] of [[1920, 1080], [1600, 900], [1536, 816], [1366, 768], [1080, 680]]) {
  test(`nothing is clipped or overflows at ${width}x${height}`, async ({ rig, page }) => {
    await page.setViewportSize({ width, height });
    const id = await library(rig);
    rig.file('Videos/2026/new.mp4', 2);
    await rig.scan();
    await rig.duplicates(id + 1);
    await rig.open();
    for (const p of PAGES) {
      await rig.nav(p);
      await page.waitForTimeout(350);
      expect(await flaws(page), p).toEqual([]);
    }
    // The longest name in the narrowest place: the inspector next to the map and the list.
    await rig.nav('Large Files');
    await page.getByRole('listbox', { name: 'Files' }).getByText(LONG).click();
    await expect(page.getByTestId('inspector').getByRole('heading')).toContainText(LONG);
    expect(await flaws(page)).toEqual([]);
    await page.getByTestId('inspector').getByRole('button', { name: 'Copy path' }).isVisible();
  });
}

test('each page keeps its own selection', async ({ rig, page }) => {
  await library(rig);
  await rig.open();
  await rig.nav('Storage Universe');
  await page.getByTestId('folder-list').getByText('Music').click();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'Music' })).toBeVisible();
  // Large Files starts without details instead of describing the folder from the map.
  await rig.nav('Large Files');
  await expect(page.getByRole('listbox', { name: 'Files' }).getByRole('option').first()).toContainText('trip.mp4');
  await expect(page.getByTestId('inspector')).toBeHidden();
  await page.getByRole('listbox', { name: 'Files' }).getByText('clip.mp4').click();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'clip.mp4' })).toBeVisible();
  // Filtering the file away takes its details with it.
  await page.getByLabel('Category').selectOption('audio');
  await expect(page.getByTestId('inspector')).toBeHidden();
  await rig.nav('Storage Universe');
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'Music' })).toBeVisible();
  // Filters are still set when the page is opened again.
  await rig.nav('Large Files');
  await expect(page.getByLabel('Category')).toHaveValue('audio');
});

test('panels resize with pointer and keyboard and remember their width', async ({ rig, page }) => {
  await library(rig);
  await rig.open();
  await rig.nav('Storage Universe');
  const panel = page.getByTestId('inspector');
  const width = async () => Math.round((await panel.boundingBox())!.width);
  const map = async () => Math.round((await page.getByTestId('storage-map').boundingBox())!.width);
  const [w0, m0] = [await width(), await map()];
  const grip = page.getByRole('separator', { name: 'Resize inspector' });
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + 5, g.y + 200);
  await page.mouse.down();
  await page.mouse.move(g.x - 75, g.y + 200, { steps: 4 });
  await page.mouse.up();
  expect(await width()).toBe(w0 + 80);
  expect(await map()).toBe(m0 - 80);
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  expect(await width()).toBe(w0 + 64);
  await page.reload();
  await expect(page.getByTestId('splash')).toBeHidden();
  await rig.nav('Storage Universe');
  expect(await width()).toBe(w0 + 64);
  // Without the panels the map takes their place.
  await page.keyboard.press('f');
  await expect(panel).toBeHidden();
  expect(await map()).toBeGreaterThan(m0 + 500);
});

test('kind filter, colours and search work on map and list together', async ({ rig, page }) => {
  await library(rig);
  await rig.open();
  await rig.nav('Storage Universe');
  const list = page.getByTestId('folder-list');
  await page.getByRole('button', { name: /^Videos/ }).last().click();
  await expect(list).toContainText('1 item');
  await expect(list).toContainText('9.0 MB');
  await expect(list).not.toContainText('Music');
  await page.getByRole('button', { name: 'Show every kind' }).click();
  await expect(list).toContainText('Music');
  for (const c of ['heat', 'age', 'kind']) {
    await page.getByLabel('Colour shows').selectOption(c);
    await expect(page.getByTestId('storage-map')).not.toHaveAttribute('data-cells', '0');
  }
  await page.getByLabel('Also search subfolders').first().click();
  await page.getByLabel('Find in this folder').fill('song');
  // A result is selected where it is; the search and the open folder stay.
  await list.getByText('song.flac').click();
  await expect(page.getByTestId('crumb-selected')).toContainText('Music / song.flac');
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'song.flac' })).toBeVisible();
});

test('one message per event, also with several listeners', async ({ rig, page }) => {
  await library(rig);
  await rig.open();
  await rig.scan();
  await expect(page.getByText(/Scan complete|Scan finished|files,/).last()).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator('[aria-live=polite] [role=status]')).toHaveCount(1);
});

test('intelligence charts lead to the files behind them, and reports are written', async ({ rig, page }) => {
  await library(rig);
  rig.file('Videos/2026/new.mp4', 8);
  await rig.scan();
  await rig.open();
  await rig.nav('Intelligence');
  await expect(page.getByTestId('growth-ranking')).toContainText('+8.0 MB');
  await expect(page.getByTestId('category-trend').getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('age-chart')).toContainText('Last month');
  await page.getByTestId('type-chart').getByRole('button', { name: /\.flac/ }).click();
  await expect(page.getByRole('heading', { name: 'Large Files' })).toBeVisible();
  await expect(page.getByLabel('Extensions')).toHaveValue('flac');
  await expect(page.getByRole('listbox', { name: 'Files' }).getByRole('option')).toHaveCount(1);
  await rig.nav('Intelligence');
  for (const [kind, head] of [['PDF', '%PDF-'], ['CSV', '\ufeffsection,item']]) {
    await page.getByRole('button', { name: 'Export report' }).click();
    await page.getByRole('button', { name: `Export as ${kind}` }).click();
    const out = path.join(rig.dir, `report.${kind.toLowerCase()}`);
    await page.getByLabel('Export path').fill(out);
    await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByText(`Report saved to ${out}`)).toBeVisible();
    expect(fs.readFileSync(out, 'utf8').startsWith(head)).toBe(true);
  }
});

test('storage of other programs is explained, not offered for deletion', async ({ rig, page }) => {
  rig.file('Apple/MobileSync/Backup/0001/ab/ab12', 110);
  rig.file('Videos/film.mp4', 20);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Smart Cleanup Planner');
  const list = page.getByRole('listbox', { name: 'Cleanup candidates' });
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(list).toContainText('film.mp4');
  await page.getByRole('button', { name: 'Other programs (1)' }).click();
  await expect(page.getByTestId('managed-list')).toContainText('iPhone and iPad backups');
  await expect(page.getByTestId('managed-list').getByRole('checkbox')).toHaveCount(0);
});

test('performance page shows real measurements', async ({ rig, page }) => {
  await library(rig);
  await rig.open();
  await rig.nav('Storage Universe');
  await rig.nav('Settings');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Performance' }).click();
  await expect(page.getByRole('region', { name: 'Engine answers' })).toContainText('Inspector');
  await expect(page.getByRole('region', { name: 'Interface' })).toContainText('Opening a page');
  await expect(page.getByRole('region', { name: 'Now' })).toContainText('files/s');
});

test('every control has a name and something to do', async ({ rig, page }) => {
  const id = await library(rig);
  rig.file('Backup/copy.mp4', 6, { seed: 3 });
  rig.file('Videos/copy.mp4', 6, { seed: 3 });
  await rig.scan();
  await rig.duplicates(id + 1);
  await rig.open();
  let seen = 0;
  const audit = async (where: string) => {
    const r = await page.evaluate(() => {
      const bad: string[] = [];
      const all = [...document.querySelectorAll<HTMLElement>('button, [role=button], [role=option], [role=separator], select, input')];
      for (const e of all) {
        // React keeps the handlers of an element on the element itself.
        const props = (e as unknown as Record<string, Record<string, unknown>>)[Object.keys(e).find((k) => k.startsWith('__reactProps$')) ?? ''] ?? {};
        const acts = ['onClick', 'onChange', 'onPointerDown', 'onKeyDown'].some((h) => typeof props[h] === 'function') || (e as HTMLButtonElement).type === 'submit';
        const name = e.getAttribute('aria-label') || e.textContent?.trim() || e.title || (e as HTMLInputElement).labels?.[0]?.textContent;
        if (!acts || !name) bad.push(e.outerHTML.slice(0, 140));
        if (e.tagName === 'BUTTON' && !e.textContent?.trim() && !e.title && !['checkbox', 'switch'].includes(e.getAttribute('role') ?? '')) bad.push(`no tooltip: ${e.outerHTML.slice(0, 140)}`);
      }
      return { n: all.length, bad };
    });
    seen += r.n;
    expect(r.bad, where).toEqual([]);
  };
  for (const p of PAGES) {
    await rig.nav(p);
    await page.waitForTimeout(300);
    await audit(p);
  }
  await rig.nav('Settings');
  for (const t of ['Scanning', 'Duplicates', 'Cleanup', 'Monitoring', 'Privacy', 'Performance', 'About']) {
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: t }).click();
    await audit(`Settings, ${t}`);
  }
  expect(seen).toBeGreaterThan(300);
});

// ---- 3D ----

interface Stage { selected: string[] | null; where(p: string[]): [number, number] | null; rig: { goal: Record<string, number>; at: Record<string, number> }; size: number }
const stage = <T>(page: Page, f: (s: Stage, a: string[]) => T, a: string[] = []) => page.evaluate(([src, x]) => (0, eval)(`(${src})`)((window as unknown as { stage: Stage }).stage, x), [f.toString(), a] as const) as Promise<T>;
const still = async (page: Page) => {
  await page.waitForTimeout(150);
  await expect(page.getByTestId('storage-map')).toHaveAttribute('data-moving', 'false', { timeout: 20_000 });
};
const press = async (page: Page, p: string[]) => {
  const at = await stage(page, (s, a) => s.where(a), p);
  const b = (await page.getByTestId('map-surface').boundingBox())!;
  await page.mouse.click(b.x + at![0], b.y + at![1]);
};
const goal = async (page: Page) => JSON.parse(await stage(page, (s) => JSON.stringify(s.rig.goal))) as Record<string, number>;
const near = (a: Record<string, number>, b: Record<string, number>) => { for (const k of Object.keys(a)) expect(a[k], k).toBeCloseTo(b[k], 1); };

const map3 = (page: Page) => ({
  tool: (name: string) => page.getByRole('toolbar', { name: 'Camera' }).getByRole('button', { name, exact: true }),
  crumbs: page.getByRole('navigation', { name: 'Folder path' }).getByRole('button'),
  heading: (name: string) => page.getByTestId('inspector').getByRole('heading', { name, exact: true }),
  drag: async (dx: number, dy: number, o: { right?: boolean } = {}) => {
    const b = (await page.getByTestId('map-surface').boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 60);
    await page.mouse.down({ button: o.right ? 'right' : 'left' });
    await page.mouse.move(b.x + 40 + dx, b.y + 60 + dy, { steps: 5 });
    await page.mouse.up({ button: o.right ? 'right' : 'left' });
    await still(page);
  },
});
/** Two clicks that must not count as one double click. */
const pause = (page: Page) => page.waitForTimeout(560);

for (const mode of ['Galaxy', 'Sunburst']) {
  test(`3D ${mode}: select, let go, open and return`, async ({ rig, page }) => {
    test.slow();
    await library(rig, { view3d: 'on' });
    await rig.open();
    await rig.nav('Storage Universe');
    await page.getByRole('button', { name: mode }).click();
    const { tool, crumbs, heading, drag } = map3(page);
    const map = page.getByTestId('storage-map');
    await expect(map).toHaveAttribute('data-3d', 'true');
    await still(page);
    expect((await page.getByTestId('map-surface').screenshot()).length).toBeGreaterThan(20_000);
    await expect(page.locator('.map-label').first()).toBeVisible();

    // A drag turns the camera and selects nothing.
    const before = await goal(page);
    await drag(100, 30);
    const start = await goal(page);
    expect(Math.abs(start.theta - before.theta)).toBeGreaterThan(0.1);
    await expect(heading('Home')).toBeVisible();

    // Click: selected everywhere, camera moves closer, the open folder stays.
    await press(page, ['Music']);
    await expect(heading('Music')).toBeVisible();
    await expect(page.getByTestId('folder-list').getByRole('option', { selected: true })).toContainText('Music');
    await expect(crumbs).toHaveCount(1);
    await still(page);
    expect((await goal(page)).d).toBeLessThan(start.d);
    // The same again: nothing selected, exactly the camera from before.
    await press(page, ['Music']);
    await expect(heading('Home')).toBeVisible();
    await still(page);
    near(await goal(page), start);

    // From one selection straight to another; Escape still returns to the start.
    await pause(page);
    await press(page, ['Music']);
    await pause(page);
    await page.getByTestId('folder-list').getByText('Videos').click();
    await expect(heading('Videos')).toBeVisible();
    await still(page);
    await page.keyboard.press('Escape');
    await expect(heading('Home')).toBeVisible();
    await still(page);
    near(await goal(page), start);

    // Empty space lets go as well.
    await page.getByTestId('folder-list').getByText('Music').click();
    await still(page);
    const b = (await page.getByTestId('map-surface').boundingBox())!;
    await page.mouse.click(b.x + 4, b.y + b.height - 6);
    await expect(heading('Home')).toBeVisible();
    await still(page);
    near(await goal(page), start);

    // Double click opens the folder with its real contents; Back brings the old camera.
    await pause(page);
    const at = await stage(page, (s, a) => s.where(a), ['Music']);
    await page.mouse.dblclick(b.x + at![0], b.y + at![1]);
    await expect(crumbs).toHaveCount(2);
    await expect(page.getByTestId('folder-list')).toContainText('song.flac');
    await still(page);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(crumbs).toHaveCount(1);
    await still(page);
    near(await goal(page), start);

    // Camera buttons.
    const d = (await goal(page)).d;
    await tool('Zoom in').click();
    expect((await goal(page)).d).toBeLessThan(d);
    await tool('Previous view').click();
    await still(page);
    near(await goal(page), start);
    await tool('Top view').click();
    expect((await goal(page)).phi).toBeLessThan(0.01);
    await tool('Reset camera').click();
    await still(page);
    near(await goal(page), before);
    await expect(tool('Focus selection')).toBeDisabled();
    for (let i = 0; i < 12; i++) await tool('Zoom out').click();
    await still(page);
    // Never small, never off to the side.
    const far = await goal(page);
    expect(far.d).toBeLessThan(before.d * 1.7);
    expect(Math.hypot(far.x, far.y, far.z)).toBeLessThan(5);
    await tool('Pan mode').click();
    const p0 = await goal(page);
    await drag(60, 0);
    const p1 = await goal(page);
    expect([p1.theta, p1.phi]).toEqual([p0.theta, p0.phi]);
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z)).toBeGreaterThan(1);
    await tool('Orbit mode').click();
    await tool('Fit to view').click();

    // Switching maps and coming back keeps folder, selection and camera.
    await still(page);
    await page.getByTestId('folder-list').getByText('Videos').click();
    await still(page);
    await page.getByRole('button', { name: 'Treemap' }).click();
    await expect(heading('Videos')).toBeVisible();
    await page.getByRole('button', { name: mode }).click();
    await still(page);
    await expect(heading('Videos')).toBeVisible();
    await tool('Root overview').click();
    await expect(heading('Home')).toBeVisible();

    // Keyboard: walk to an item, open it, go up.
    await page.getByTestId('map-surface').focus();
    await page.keyboard.press('ArrowRight');
    await expect(heading('Videos')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(crumbs).toHaveCount(2);
    await page.keyboard.press('Backspace');
    await expect(crumbs).toHaveCount(1);
    await still(page);
  });

  test(`3D ${mode}: what is drawn is where it can be clicked`, async ({ rig, page }) => {
    test.slow();
    rig.file('Films/a.mp4', 9);
    rig.file('Sound/b.flac', 7);
    rig.file('Pages/c.pdf', 5);
    rig.file('Packs/d.zip', 4);
    await rig.settings({ view3d: 'on' });
    await rig.scan();
    await rig.open();
    await rig.nav('Storage Universe');
    await page.getByRole('button', { name: mode }).click();
    await still(page);
    await page.addStyleTag({ content: '.map-label { visibility: hidden }' });
    const files = [['Films', 'a.mp4'], ['Sound', 'b.flac'], ['Pages', 'c.pdf'], ['Packs', 'd.zip']];
    const check = async (when: string) => {
      const at: ([number, number] | null)[] = [];
      for (const f of files) at.push(await stage(page, (s, a) => s.where(a), f));
      const png = (await page.getByTestId('map-surface').screenshot()).toString('base64');
      const got = await page.evaluate(async ([src, pts]) => {
        const img = new Image();
        img.src = `data:image/png;base64,${src}`;
        await img.decode();
        const c = document.createElement('canvas');
        [c.width, c.height] = [img.width, img.height];
        const x = c.getContext('2d')!;
        x.drawImage(img, 0, 0);
        return (pts as ([number, number] | null)[]).map((p) => (p && p[0] > 4 && p[1] > 4 && p[0] < c.width - 4 && p[1] < c.height - 60 ? [...x.getImageData(p[0], p[1], 1, 1).data].slice(0, 3) : null));
      }, [png, at] as const);
      // Strongest channel of each kind's colour: video red, audio blue, document blue, archive red.
      const want = [[0, 1], [2, 1], [2, 0], [0, 2]];
      let seen = 0;
      got.forEach((c, i) => {
        if (!c) return;
        seen++;
        expect(c[want[i][0]] - c[want[i][1]], `${when}: ${files[i]} shows ${c}`).toBeGreaterThan(25);
      });
      return seen;
    };
    // In the galaxy one file can hide another; the sunburst never hides anything.
    expect(await check('at the start')).toBeGreaterThan(2);
    if (mode === 'Galaxy') return;
    const b = (await page.getByTestId('map-surface').boundingBox())!;
    // Zooming keeps what is under the pointer in place, so this file must stay visible.
    const film = await stage(page, (s, a) => s.where(a), files[0]);
    await page.mouse.move(b.x + film![0], b.y + film![1]);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
    await still(page);
    expect(await check('zoomed to the side')).toBeGreaterThan(0);
    await map3(page).drag(70, 40, { right: true });
    expect(await check('after moving')).toBeGreaterThan(0);
  });
}

test('3D: quick clicks, resizing, lost graphics and full screen', async ({ rig, page }) => {
  test.slow();
  await library(rig, { view3d: 'on' });
  await rig.open();
  await rig.nav('Storage Universe');
  await page.getByRole('button', { name: 'Sunburst' }).click();
  await still(page);
  const { heading, crumbs, tool } = map3(page);
  const start = await goal(page);
  // Many selections in a row, each interrupting the last flight: the last one counts.
  const list = page.getByTestId('folder-list');
  for (const n of ['Videos', 'Music', 'Pictures', 'AppData', 'Music']) await list.getByText(n, { exact: false }).first().click({ delay: 0 });
  await expect(heading('Music')).toBeVisible();
  await expect(crumbs).toHaveCount(1);
  await still(page);
  await page.keyboard.press('Escape');
  await still(page);
  near(await goal(page), start);
  // A resized window keeps the whole picture framed.
  await page.setViewportSize({ width: 1100, height: 700 });
  await still(page);
  const small = await stage(page, (s) => ['Videos', 'Music', 'Pictures', 'AppData'].map((n) => s.where([n])));
  const b = (await page.getByTestId('map-surface').boundingBox())!;
  for (const p of small) expect(p![0] > 0 && p![0] < b.width && p![1] > 0 && p![1] < b.height).toBe(true);
  // Lost graphics: a new context, the same folder and selection.
  await list.getByText('Music').click();
  await still(page);
  await page.evaluate(() => (document.querySelector('[data-testid=map-surface]') as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  await page.waitForTimeout(900);
  await expect(page.getByTestId('storage-map')).toHaveAttribute('data-3d', 'true');
  await still(page);
  await expect(heading('Music')).toBeVisible();
  expect((await page.getByTestId('map-surface').screenshot()).length).toBeGreaterThan(15_000);
  // Full screen hides everything but path, tools and the selection.
  await tool('Full screen').click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await expect(page.getByTestId('selected-summary')).toContainText('Music');
  await expect(page.getByRole('navigation', { name: 'Folder path' })).toBeVisible();
  await tool('Leave full screen').click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(heading('Music')).toBeVisible();
});

test('3D stays off when only software graphics are available, unless asked for', async ({ rig, page }) => {
  await library(rig, { view3d: 'auto' });
  await rig.open();
  await rig.nav('Storage Universe');
  await page.getByRole('button', { name: 'Galaxy' }).click();
  await expect(page.getByText(/Showing the flat map/)).toBeVisible();
  await expect(page.getByTestId('storage-map')).not.toHaveAttribute('data-3d', 'true');
  await page.getByRole('button', { name: 'Use 3D anyway' }).click();
  await expect(page.getByTestId('storage-map')).toHaveAttribute('data-3d', 'true');
});

test('reduced motion jumps instead of flying', async ({ rig, page }) => {
  await library(rig, { view3d: 'on', reduceMotion: true });
  await rig.open();
  await rig.nav('Storage Universe');
  await page.getByRole('button', { name: 'Galaxy' }).click();
  await still(page);
  await press(page, ['Music']);
  await expect(page.getByTestId('crumb-selected')).toContainText('Music');
  await page.waitForTimeout(120);
  const [at, to] = [await stage(page, (s) => s.rig.at.d), await stage(page, (s) => s.rig.goal.d)];
  expect(at).toBe(to);
});
