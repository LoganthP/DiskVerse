import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import fs from 'node:fs';

const REPO = 'https://github.com/LoganthP/DiskVerse';
const LIVE = !!process.env.SITE_URL;
const RELEASE = {
  version: '1.3.0', tag: 'v1.3.0', published: '2027-01-01T12:00:00Z', file: 'DiskVerse_1.3.0_x64-setup.exe', bytes: 7_340_032,
  url: `${REPO}/releases/download/v1.3.0/DiskVerse_1.3.0_x64-setup.exe`, sha256: 'ab'.repeat(32), notes: `${REPO}/releases/tag/v1.3.0`,
};
/** Any script error, console error or missing file fails the test that caused it. */
const test = base.extend<{ problems: string[] }>({
  problems: [async ({ page }, use) => {
    const list: string[] = [];
    page.on('pageerror', (e) => list.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/release\.json|404/.test(m.text()) && list.push(m.text()));
    page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('release.json') && list.push(`${r.status()} ${r.url()}`));
    await use(list);
    expect(list).toEqual([]);
  }, { auto: true }],
});
const release = (p: Page, r: unknown, status = 200) => p.route('**/release.json', (x) => x.fulfill({ status, json: r }));
const live = (p: Page) => expect(p.locator('.stage')).toHaveClass(/live/, { timeout: 20_000 });
const seen = (p: Page, id: string) => p.locator(id).evaluate((e) => { scrollTo({ top: e.getBoundingClientRect().top + scrollY, behavior: 'instant' }); });
const calm = (p: Page) => p.emulateMedia({ reducedMotion: 'reduce' });

test('the opening shows the product, the repository and the download', async ({ page }) => {
  if (!LIVE) await release(page, RELEASE);
  await page.goto('');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your Storage. Without the Mystery.');
  const repo = page.getByRole('banner').getByRole('link', { name: 'DiskVerse', exact: true });
  await expect(repo).toHaveText('DiskVerse');
  await expect(repo).toHaveAttribute('href', REPO);
  await expect(page.getByRole('link', { name: 'Download for Windows', exact: true })).toBeVisible();
  await live(page);
  // Something is really drawn.
  const colors = await page.locator('#map').evaluate((c: HTMLCanvasElement) => new Promise<number>((done) => requestAnimationFrame(() => {
    const m = document.createElement('canvas'); m.width = 120; m.height = 80;
    const g = m.getContext('2d')!; g.drawImage(c, 0, 0, 120, 80);
    done(new Set(Array.from(new Uint32Array(g.getImageData(0, 0, 120, 80).data.buffer))).size);
  })));
  expect(colors).toBeGreaterThan(20);
});

test('scrolling turns the galaxy into a sunburst and a treemap', async ({ page }) => {
  await page.goto('');
  await live(page);
  await page.getByRole('link', { name: 'Explore DiskVerse' }).click();
  const on = (n: string) => expect(page.getByRole('group', { name: 'Shape' }).getByRole('button', { name: n })).toHaveAttribute('aria-pressed', 'true');
  await on('Galaxy');
  const go = (k: number) => page.evaluate((f) => { const e = document.querySelector<HTMLElement>('#explore')!; scrollTo({ top: e.offsetTop + (e.offsetHeight - innerHeight) * f, behavior: 'instant' }); }, k);
  await go(0.5); await on('Sunburst');
  await go(0.94); await on('Treemap');
  await expect(page.locator('#view-text')).toContainText('its area is its size');
  await page.locator('.views').getByRole('button', { name: 'Galaxy' }).click();
  await on('Galaxy');
});

test('a folder can be opened from the list, the menu and the map', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await live(page);
  await seen(page, '#explore');
  await page.locator('#folder').selectOption('Pictures');
  await expect(page.locator('#inspect')).toContainText('52.0 GB');
  await expect(page.locator('#inspect')).toContainText('150 files');
  await page.getByRole('button', { name: 'Sample drive' }).click();
  await page.locator('#pick-list').getByRole('button', { name: /Videos/ }).click();
  await expect(page.locator('#crumb')).toHaveText('/ Videos');
  await page.keyboard.press('Escape');
  await page.locator('.views').getByRole('button', { name: 'Treemap' }).click();
  await page.waitForTimeout(700);
  // The largest folder lies at the left of the map.
  const at = await page.locator('#labels span').first().evaluate((e) => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
  await page.mouse.move(at[0], at[1]);
  await expect(page.locator('#tip')).toContainText('in Videos');
  await page.mouse.click(at[0], at[1]);
  await expect(page.locator('#crumb')).toHaveText('/ Videos');
  await expect(page.getByText('This is sample data; the page cannot see your computer.')).toBeVisible();
});

test('without WebGL the pictures take over and the buttons still work', async ({ page }) => {
  await page.addInitScript(() => { const f = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, ...a: unknown[]) { return t.startsWith('webgl') ? null : (f as (...x: unknown[]) => unknown).call(this, t, ...a); } as typeof f; });
  await page.goto('');
  await expect(page.locator('html')).toHaveClass(/no3d/);
  await seen(page, '#explore');
  await page.locator('.views').getByRole('button', { name: 'Sunburst' }).click();
  await expect(page.locator('#poster img')).toHaveAttribute('src', /poster-sunburst/);
  await expect.poll(() => page.locator('#poster img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(1000);
});

test('each question about space gives a different answer that adds up', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await seen(page, '#space');
  const answers = new Set<string>();
  for (const b of await page.getByRole('group', { name: 'Question' }).getByRole('button').all()) {
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    const gb = parseInt((await page.locator('#ask-gb').textContent())!);
    expect(gb).toBeGreaterThan(10); expect(gb).toBeLessThan(412);
    answers.add(`${gb} ${await page.locator('#ask-list').textContent()}`);
  }
  expect(answers.size).toBe(5);
});

test('the duplicate check separates equal from similar', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await seen(page, '#duplicates');
  await page.getByRole('button', { name: /Same full content/ }).click();
  await expect(page.locator('#suspects .out')).toHaveCount(3);
  await expect(page.locator('#suspects')).toContainText('Similar, but different in the middle');
  await page.getByRole('button', { name: /Compared byte by byte/ }).click();
  await expect(page.locator('#suspects .extra')).toHaveCount(2);
  await expect(page.locator('#verdict')).toContainText('8.4 GB');
});

test('the time machine follows the keyboard', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await seen(page, '#time');
  const dial = page.getByRole('slider', { name: /Snapshot/ });
  await expect(page.locator('#time-total')).toHaveText('412 GB');
  await dial.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('#time-total')).toHaveText('355 GB');
  await expect(page.locator('#time-new')).toContainText('Nothing yet');
  await page.keyboard.press('End');
  await expect(page.locator('#time-delta')).toContainText('57 GB more');
});

test('the cleanup demonstration asks before it moves and can undo', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await seen(page, '#cleanup');
  const desk = page.locator('#desk');
  await expect(desk.getByRole('button', { name: 'Add to review' })).toBeDisabled();
  await desk.getByRole('checkbox', { name: /Goa trip/ }).check();
  await desk.getByRole('checkbox', { name: /level\.pak/ }).check();
  await desk.getByRole('button', { name: 'Add to review' }).click();
  await expect(desk).toContainText('Nothing has been moved');
  await desk.getByRole('button', { name: 'Check and move' }).click();
  await expect(desk.getByRole('button', { name: 'Move to Recycle Bin' })).toBeDisabled();
  await desk.getByRole('checkbox', { name: /needs care/ }).check();
  await desk.getByRole('button', { name: 'Move to Recycle Bin' }).click();
  await desk.getByRole('button', { name: /^Restore Goa/ }).click();
  await desk.getByRole('button', { name: /^Restore level/ }).click();
  await expect(desk).toContainText('Everything is back');
});

test('the gallery works with buttons, keys and in large', async ({ page }) => {
  await calm(page);
  await page.goto('');
  await seen(page, '#screens');
  for (const b of await page.getByRole('group', { name: 'Choose a picture' }).getByRole('button').all()) {
    await b.click();
    const img = page.locator('#reel button[data-at="0"] img');
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(1200);
    await expect(img).toHaveAttribute('alt', `${await b.textContent()} in DiskVerse`);
  }
  await page.locator('#reel').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#shot-text')).toContainText('Command Center');
  await page.getByRole('button', { name: 'Enlarge Command Center' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog')).toContainText('3D Galaxy');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('features lead to parts of the page, questions open, links lead somewhere', async ({ page }) => {
  await page.goto('');
  const links = page.locator('#index a');
  await expect(links).toHaveCount(13);
  for (const a of await page.locator('a[href^="#"]').all()) await expect(page.locator((await a.getAttribute('href'))!)).toHaveCount(1);
  for (const s of await page.locator('#questions summary, #download summary').all()) { await s.click(); await expect(s.locator('..')).toHaveAttribute('open', ''); }
  for (const a of await page.locator('a:not([href^="#"])').all()) expect(await a.getAttribute('href')).toMatch(/^https:\/\/github\.com\/LoganthP\/DiskVerse/);
  // Every file the page names is inside the folder GitHub Pages serves it from.
  const files = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => i.src).map((i) => new URL(i.src).pathname));
  expect(files.every((f) => f.includes('/DiskVerse/'))).toBe(true);
});

test('the download follows the published release', async ({ page, context }) => {
  test.skip(LIVE, 'checked against the real release below');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await release(page, RELEASE);
  await page.goto('');
  for (const a of await page.locator('[data-download]').all()) await expect(a).toHaveAttribute('href', RELEASE.url);
  const d = page.locator('#download');
  await expect(d).toContainText('1.3.0'); await expect(d).toContainText('January 1, 2027'); await expect(d).toContainText('7.0 MB');
  await expect(d.locator('[data-command]')).toContainText(RELEASE.file);
  await d.getByRole('button', { name: 'Copy SHA-256' }).click();
  await expect(d.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RELEASE.sha256);
});

for (const [what, r, status] of [
  ['missing', null, 404], ['empty', {}, 200], ['from elsewhere', { ...RELEASE, url: 'https://example.com/DiskVerse_1.3.0_x64-setup.exe' }, 200],
  ['without a checksum', { ...RELEASE, sha256: '' }, 200], ['tiny', { ...RELEASE, bytes: 12 }, 200],
] as const) {
  test(`release information that is ${what} never becomes a download`, async ({ page }) => {
    test.skip(LIVE);
    await release(page, r, status);
    await page.goto('');
    await expect(page.locator('[data-status]')).toContainText('could not be looked up');
    for (const a of await page.locator('[data-download]').all()) await expect(a).toHaveAttribute('href', `${REPO}/releases`);
    await expect(page.locator('.facts')).toBeHidden();
    await expect(page.locator('[data-sum-box]')).toBeHidden();
  });
}

for (const [width, height] of [[1920, 1080], [1366, 768], [820, 1180], [390, 844], [320, 640]] as const) {
  test(`nothing runs off the page at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await calm(page);
    if (!LIVE) await release(page, RELEASE);
    await page.goto('');
    await live(page);
    const wide = await page.evaluate(() => {
      const bad = [...document.querySelectorAll<HTMLElement>('main :is(h1,h2,h3,p,a,button,li,dd,code,select,input), header *, footer *')].filter((e) => {
        if (e.closest('#reel, #labels, dialog, .strip, svg') || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return false;
        const b = e.getBoundingClientRect();
        return b.right > innerWidth + 1 || b.left < -1;
      }).map((e) => `${e.tagName}.${e.className} ${e.textContent!.slice(0, 30)}`);
      return { scroll: document.documentElement.scrollWidth - innerWidth, bad };
    });
    expect(wide).toEqual({ scroll: 0, bad: [] });
    if (width < 1080) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('navigation', { name: 'Page' }).getByRole('link', { name: 'Questions' }).click();
      await expect(page.getByRole('heading', { name: 'Questions' })).toBeInViewport();
    }
  });
}

test('the keyboard reaches the content first, and movement can be switched off', async ({ page }) => {
  await page.goto('');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused();
  const off = page.getByRole('button', { name: 'Turn animation off' });
  await off.click();
  await expect(page.locator('html')).toHaveClass(/calm/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/calm/);
  await page.getByRole('button', { name: 'Turn animation on' }).click();
  await expect(page.locator('html')).not.toHaveClass(/calm/);
});

test('reduced motion stops the turning', async ({ page }) => {
  await calm(page);
  await page.goto('?probe');
  await live(page);
  const yaw = () => page.evaluate(() => (window as unknown as { map: { spin: number; raf: number } }).map).then((m) => m.spin);
  expect(await yaw()).toBe(0);
});

test('automatic accessibility checks pass', async ({ page }) => {
  await calm(page);
  if (!LIVE) await release(page, RELEASE);
  await page.goto('');
  await live(page);
  for (const id of ['#top', '#explore', '#space', '#duplicates', '#time', '#cleanup', '#screens', '#features', '#privacy', '#download', '#questions']) {
    if (id !== '#top') await seen(page, id);
    await page.waitForTimeout(150);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(r.violations.map((v) => `${id} ${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
  }
});

test('the published installer is the one the page describes', async ({ page, request }) => {
  test.skip(!LIVE, 'needs the published site');
  await page.goto('');
  const r = await (await request.get('release.json')).json();
  await expect(page.getByRole('link', { name: 'Download for Windows', exact: true })).toHaveAttribute('href', r.url);
  const wait = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download DiskVerse for Windows' }).click();
  const d = await wait;
  expect(d.suggestedFilename()).toBe(r.file);
  const bytes = fs.readFileSync(await d.path());
  expect(bytes.length).toBe(r.bytes);
  const { createHash } = await import('node:crypto');
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(r.sha256);
  expect((await request.get(r.notes)).ok()).toBe(true);
  expect((await request.get(REPO)).ok()).toBe(true);
});
